import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { UserRole } from '@eventx/shared-types';
import dotenv from 'dotenv';
import type { Logger } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { parseEnv, type AppEnv } from '../../config/env';
import {
  NotificationChannel as PrismaNotificationChannel,
  NotificationStatus as PrismaNotificationStatus,
  UserRole as PrismaUserRole,
  type PrismaClient,
} from '../../generated/prisma';
import { createPrismaClient } from '../../infrastructure/prisma';
import { hashPassword } from '../../shared/crypto';
import { signAccessToken } from '../../shared/jwt';
import { computeDelayUntilNextUtcRun, RetentionCleanupWorker } from './retention-cleanup.worker';
import { RetentionRepository } from './retention.repository';

function loadTestEnv(): AppEnv {
  const rootEnv = path.resolve(__dirname, '../../../../../.env');
  if (fs.existsSync(rootEnv)) {
    dotenv.config({ path: rootEnv });
  }
  return parseEnv({
    ...process.env,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL:
      process.env.DATABASE_URL ??
      'postgresql://eventx:eventx_local_dev_pw@localhost:5433/eventx?schema=public',
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    RABBITMQ_URL: process.env.RABBITMQ_URL ?? 'amqp://eventx:eventx_local_dev_pw@localhost:5672',
    JWT_ACCESS_SECRET:
      process.env.JWT_ACCESS_SECRET ?? 'eventx-test-access-secret-minimum-32-characters',
    PAYMENT_WEBHOOK_SECRET:
      process.env.PAYMENT_WEBHOOK_SECRET ?? 'eventx-test-webhook-secret-minimum-32-characters',
  });
}

describe('Automatic 30-Day Audit Logs & Notifications Retention Cleanup', () => {
  let env: AppEnv;
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdAuditLogIds: string[] = [];
  const createdNotificationIds: string[] = [];

  beforeAll(() => {
    env = loadTestEnv();
    prisma = createPrismaClient(env.DATABASE_URL);
  });

  afterAll(async () => {
    if (createdNotificationIds.length > 0) {
      await prisma.notification.deleteMany({ where: { id: { in: createdNotificationIds } } });
    }
    if (createdAuditLogIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { id: { in: createdAuditLogIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  async function createTestUser(role: PrismaUserRole) {
    const id = crypto.randomUUID();
    const email = `ret-${role.toLowerCase()}-${id}@eventx.test`;
    const passwordHash = await hashPassword('RetentionTest123!', env.BCRYPT_ROUNDS);
    await prisma.user.create({
      data: {
        id,
        email,
        passwordHash,
        fullName: `Retention ${role}`,
        role,
        isActive: true,
      },
    });
    createdUserIds.push(id);
    const token = signAccessToken(
      { userId: id, role: role as unknown as UserRole },
      env.JWT_ACCESS_SECRET,
      env.JWT_ACCESS_TTL,
    );
    return { id, email, token };
  }

  it('computes delay until next 02:00 AM UTC accurately', () => {
    const before2Am = new Date('2026-12-12T01:15:00.000Z');
    expect(computeDelayUntilNextUtcRun(before2Am, 2, 0)).toBe(45 * 60 * 1000);

    const exact2Am = new Date('2026-12-12T02:00:00.000Z');
    expect(computeDelayUntilNextUtcRun(exact2Am, 2, 0)).toBe(24 * 60 * 60 * 1000);

    const after2Am = new Date('2026-12-12T03:00:00.000Z');
    expect(computeDelayUntilNextUtcRun(after2Am, 2, 0)).toBe(23 * 60 * 60 * 1000);
  });

  it('deletes >30d operational audit logs and all >30d notifications while preserving <30d records, protected financial logs, and Admin dashboard visibility', async () => {
    const app = createApp({ env, prisma });
    const admin = await createTestUser(PrismaUserRole.ADMIN);
    const customer = await createTestUser(PrismaUserRole.CUSTOMER);

    const now = new Date();
    const oldDate = new Date(now.getTime() - 35 * 24 * 60 * 60 * 1000);
    const recentDate = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);

    const oldOperationalAuditId = crypto.randomUUID();
    const oldProtectedAuditId = crypto.randomUUID();
    const recentAuditId = crypto.randomUUID();
    createdAuditLogIds.push(oldOperationalAuditId, oldProtectedAuditId, recentAuditId);

    await prisma.auditLog.createMany({
      data: [
        {
          id: oldOperationalAuditId,
          actorId: admin.id,
          action: 'ADMIN_USER_UPDATED',
          targetType: 'USER',
          targetId: customer.id,
          metadata: { source: 'retention-test' },
          createdAt: oldDate,
        },
        {
          id: oldProtectedAuditId,
          actorId: admin.id,
          action: 'PAYMENT_REFUNDED',
          targetType: 'PAYMENT',
          targetId: crypto.randomUUID(),
          metadata: { source: 'retention-test', compliance: true },
          createdAt: oldDate,
        },
        {
          id: recentAuditId,
          actorId: admin.id,
          action: 'ADMIN_EVENT_CANCELLED',
          targetType: 'EVENT',
          targetId: crypto.randomUUID(),
          metadata: { source: 'retention-test' },
          createdAt: recentDate,
        },
      ],
    });

    const oldSentNotifId = crypto.randomUUID();
    const oldPendingNotifId = crypto.randomUUID();
    const oldFailedNotifId = crypto.randomUUID();
    const recentNotifId = crypto.randomUUID();
    createdNotificationIds.push(oldSentNotifId, oldPendingNotifId, oldFailedNotifId, recentNotifId);

    await prisma.notification.createMany({
      data: [
        {
          id: oldSentNotifId,
          outboxEventId: crypto.randomUUID(),
          userId: customer.id,
          recipientEmail: customer.email,
          eventType: 'booking.confirmed',
          channel: PrismaNotificationChannel.EMAIL,
          subject: 'Old Sent Notification',
          body: 'Old sent body',
          status: PrismaNotificationStatus.SENT,
          sentAt: oldDate,
          createdAt: oldDate,
        },
        {
          id: oldPendingNotifId,
          outboxEventId: crypto.randomUUID(),
          userId: customer.id,
          recipientEmail: customer.email,
          eventType: 'booking.confirmed',
          channel: PrismaNotificationChannel.EMAIL,
          subject: 'Old Unread/Pending Notification',
          body: 'Old pending body',
          status: PrismaNotificationStatus.PENDING,
          createdAt: oldDate,
        },
        {
          id: oldFailedNotifId,
          outboxEventId: crypto.randomUUID(),
          userId: customer.id,
          recipientEmail: customer.email,
          eventType: 'booking.confirmed',
          channel: PrismaNotificationChannel.EMAIL,
          subject: 'Old Failed Notification',
          body: 'Old failed body',
          status: PrismaNotificationStatus.FAILED,
          createdAt: oldDate,
        },
        {
          id: recentNotifId,
          outboxEventId: crypto.randomUUID(),
          userId: customer.id,
          recipientEmail: customer.email,
          eventType: 'booking.confirmed',
          channel: PrismaNotificationChannel.EMAIL,
          subject: 'Recent Notification',
          body: 'Recent body',
          status: PrismaNotificationStatus.SENT,
          sentAt: recentDate,
          createdAt: recentDate,
        },
      ],
    });

    const repo = new RetentionRepository(prisma);
    const worker = new RetentionCleanupWorker(repo, {
      retentionDays: 30,
      batchSize: 500,
    });

    const firstRun = await worker.runOnce();
    expect(firstRun.skipped).toBe(false);
    expect(firstRun.deletedAuditLogs).toBeGreaterThanOrEqual(1);
    expect(firstRun.deletedNotifications).toBeGreaterThanOrEqual(3);

    // Repeated execution is safe and idempotent
    const secondRun = await worker.runOnce();
    expect(secondRun.skipped).toBe(false);

    // Verify exact audit log & notification retention state
    const [remainingAudits, remainingNotifs, userStillExists] = await Promise.all([
      prisma.auditLog.findMany({
        where: { id: { in: [oldOperationalAuditId, oldProtectedAuditId, recentAuditId] } },
      }),
      prisma.notification.findMany({
        where: {
          id: { in: [oldSentNotifId, oldPendingNotifId, oldFailedNotifId, recentNotifId] },
        },
      }),
      prisma.user.findUnique({ where: { id: customer.id } }),
    ]);

    expect(remainingAudits.map((a) => a.id).sort()).toEqual(
      [oldProtectedAuditId, recentAuditId].sort(),
    );
    expect(remainingNotifs.map((n) => n.id)).toEqual([recentNotifId]);
    expect(userStillExists).not.toBeNull();

    // Admin dashboard still shows recent audit logs
    const adminLogsRes = await request(app)
      .get(`/api/v1/admin/audit-logs?actorId=${admin.id}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminLogsRes.status).toBe(200);
    const returnedIds = (adminLogsRes.body.data as Array<{ id: string }>).map((l) => l.id);
    expect(returnedIds).toContain(recentAuditId);
    expect(returnedIds).not.toContain(oldOperationalAuditId);
  });

  it('processes large volumes in batches without overlapping concurrent runs', async () => {
    const admin = await createTestUser(PrismaUserRole.ADMIN);
    const customer = await createTestUser(PrismaUserRole.CUSTOMER);
    const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);

    const auditBatchIds = Array.from({ length: 11 }, () => crypto.randomUUID());
    const notifBatchIds = Array.from({ length: 11 }, () => crypto.randomUUID());
    createdAuditLogIds.push(...auditBatchIds);
    createdNotificationIds.push(...notifBatchIds);

    await prisma.auditLog.createMany({
      data: auditBatchIds.map((id) => ({
        id,
        actorId: admin.id,
        action: 'ADMIN_USER_UPDATED',
        targetType: 'USER',
        targetId: customer.id,
        metadata: { batch: true },
        createdAt: oldDate,
      })),
    });

    await prisma.notification.createMany({
      data: notifBatchIds.map((id) => ({
        id,
        outboxEventId: crypto.randomUUID(),
        userId: customer.id,
        recipientEmail: customer.email,
        eventType: 'booking.confirmed',
        channel: PrismaNotificationChannel.EMAIL,
        subject: 'Batch cleanup',
        body: 'Batch cleanup body',
        status: PrismaNotificationStatus.SENT,
        createdAt: oldDate,
      })),
    });

    const repo = new RetentionRepository(prisma);
    const deleteAuditSpy = vi.spyOn(repo, 'deleteExpiredAuditLogsBatch');
    const deleteNotifSpy = vi.spyOn(repo, 'deleteExpiredNotificationsBatch');

    const worker = new RetentionCleanupWorker(repo, {
      retentionDays: 30,
      batchSize: 4,
      maxBatchesPerRun: 20,
    });

    const [run1, run2] = await Promise.all([worker.runOnce(), worker.runOnce()]);
    expect([run1.skipped, run2.skipped].sort()).toEqual([false, true]);

    const completed = run1.skipped ? run2 : run1;
    expect(completed.deletedAuditLogs).toBeGreaterThanOrEqual(11);
    expect(completed.deletedNotifications).toBeGreaterThanOrEqual(11);
    expect(deleteAuditSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(deleteNotifSpy.mock.calls.length).toBeGreaterThanOrEqual(3);

    const remainingAudits = await prisma.auditLog.count({
      where: { id: { in: auditBatchIds } },
    });
    const remainingNotifs = await prisma.notification.count({
      where: { id: { in: notifBatchIds } },
    });
    expect(remainingAudits).toBe(0);
    expect(remainingNotifs).toBe(0);
  });

  it('executes automatically on schedule and handles database failures gracefully without crashing', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-12T01:59:59.000Z'));

      const failingRepo = {
        getDatabaseUtcNow: vi.fn().mockRejectedValue(new Error('Simulated DB outage')),
        deleteExpiredAuditLogsBatch: vi.fn(),
        deleteExpiredNotificationsBatch: vi.fn(),
      } as unknown as RetentionRepository;

      const logger = {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      } as unknown as Logger;

      const worker = new RetentionCleanupWorker(
        failingRepo,
        { targetHourUtc: 2, targetMinuteUtc: 0 },
        undefined,
        logger,
      );

      worker.start();
      await vi.advanceTimersByTimeAsync(1_500);
      await worker.stop();

      expect(failingRepo.getDatabaseUtcNow).toHaveBeenCalledTimes(1);
      expect(
        (logger as unknown as { error: ReturnType<typeof vi.fn> }).error,
      ).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
