import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NotificationStatus, UserRole, type NotificationDto } from '@eventx/shared-types';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { parseEnv, type AppEnv } from '../../config/env';
import {
  type PrismaClient,
  NotificationStatus as PrismaNotificationStatus,
  UserRole as PrismaUserRole,
} from '../../generated/prisma';
import { createPrismaClient } from '../../infrastructure/prisma';
import { hashPassword } from '../../shared/crypto';
import { signAccessToken } from '../../shared/jwt';
import type { EmailMessage, EmailSender } from './email-sender.interface';
import { NotificationRepository } from './notification.repository';
import { NotificationService } from './notification.service';
import { NonRetryableNotificationError } from './notification.types';

function loadTestEnv(): AppEnv {
  const rootEnv = path.resolve(__dirname, '../../../../../.env');
  if (fs.existsSync(rootEnv)) {
    dotenv.config({ path: rootEnv });
  }
  return parseEnv({
    ...process.env,
    NODE_ENV: 'test',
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

describe('Notifications Service & GET /api/v1/notifications (PostgreSQL)', () => {
  let env: AppEnv;
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdNotificationIds: string[] = [];

  beforeAll(() => {
    env = loadTestEnv();
    prisma = createPrismaClient(env.DATABASE_URL);
  });

  afterAll(async () => {
    if (createdNotificationIds.length > 0) {
      await prisma.notification.deleteMany({ where: { id: { in: createdNotificationIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('requires authentication and isolates notifications by owner, status filter, and admin visibility', async () => {
    const app = createApp({ env, prisma });
    const passwordHash = await hashPassword('Password123!', 4);

    const customerA = await prisma.user.create({
      data: {
        email: `notif-cust-a-${crypto.randomUUID()}@eventx.test`,
        passwordHash,
        fullName: 'Customer A',
        role: PrismaUserRole.CUSTOMER,
      },
    });
    const customerB = await prisma.user.create({
      data: {
        email: `notif-cust-b-${crypto.randomUUID()}@eventx.test`,
        passwordHash,
        fullName: 'Customer B',
        role: PrismaUserRole.CUSTOMER,
      },
    });
    const adminUser = await prisma.user.create({
      data: {
        email: `notif-admin-${crypto.randomUUID()}@eventx.test`,
        passwordHash,
        fullName: 'Notif Admin',
        role: PrismaUserRole.ADMIN,
      },
    });
    createdUserIds.push(customerA.id, customerB.id, adminUser.id);

    const n1 = await prisma.notification.create({
      data: {
        outboxEventId: crypto.randomUUID(),
        userId: customerA.id,
        recipientEmail: customerA.email,
        eventType: 'booking.confirmed',
        subject: 'Booking Confirmed',
        body: 'Seats reserved',
        status: PrismaNotificationStatus.SENT,
        sentAt: new Date(),
      },
    });
    const n2 = await prisma.notification.create({
      data: {
        outboxEventId: crypto.randomUUID(),
        userId: customerA.id,
        recipientEmail: customerA.email,
        eventType: 'payment.failed',
        subject: 'Payment Failed',
        body: 'Declined',
        status: PrismaNotificationStatus.FAILED,
        errorMessage: 'SMTP error',
      },
    });
    const n3 = await prisma.notification.create({
      data: {
        outboxEventId: crypto.randomUUID(),
        userId: customerB.id,
        recipientEmail: customerB.email,
        eventType: 'payment.refunded',
        subject: 'Refund Issued',
        body: 'Refunded',
        status: PrismaNotificationStatus.SENT,
        sentAt: new Date(),
      },
    });
    createdNotificationIds.push(n1.id, n2.id, n3.id);

    const unauthRes = await request(app).get('/api/v1/notifications');
    expect(unauthRes.status).toBe(401);

    const tokenA = signAccessToken(
      { userId: customerA.id, role: UserRole.CUSTOMER },
      env.JWT_ACCESS_SECRET,
      env.JWT_ACCESS_TTL,
    );
    const listARes = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(listARes.status).toBe(200);
    const aItems = listARes.body.data as NotificationDto[];
    expect(aItems.map((item) => item.id).sort()).toEqual([n1.id, n2.id].sort());

    const filteredRes = await request(app)
      .get(`/api/v1/notifications?status=${NotificationStatus.FAILED}`)
      .set('Authorization', `Bearer ${tokenA}`);

    expect(filteredRes.status).toBe(200);
    const filteredItems = filteredRes.body.data as NotificationDto[];
    expect(filteredItems).toHaveLength(1);
    expect(filteredItems[0]?.id).toBe(n2.id);
    expect(filteredItems[0]?.errorMessage).toBe('SMTP error');

    const adminToken = signAccessToken(
      { userId: adminUser.id, role: UserRole.ADMIN },
      env.JWT_ACCESS_SECRET,
      env.JWT_ACCESS_TTL,
    );
    const adminListRes = await request(app)
      .get('/api/v1/notifications?limit=50')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(adminListRes.status).toBe(200);
    const adminIds = (adminListRes.body.data as NotificationDto[]).map((item) => item.id);
    expect(adminIds).toEqual(expect.arrayContaining([n1.id, n2.id, n3.id]));
  });

  it('renders all 5 domain notification templates cleanly and enforces outbox_event_id deduplication', async () => {
    const user = await prisma.user.create({
      data: {
        email: `notif-tmpl-${crypto.randomUUID()}@eventx.test`,
        passwordHash: 'hash',
        fullName: 'Template User',
        role: PrismaUserRole.CUSTOMER,
      },
    });
    createdUserIds.push(user.id);

    const sentMessages: EmailMessage[] = [];
    const memorySender: EmailSender = {
      send: async (msg) => {
        sentMessages.push(msg);
      },
    };

    const repo = new NotificationRepository(prisma);
    const service = new NotificationService(repo, memorySender);

    const domainEvents: Array<{ eventType: string; payload: Record<string, unknown> }> = [
      {
        eventType: 'booking.confirmed',
        payload: {
          bookingId: crypto.randomUUID(),
          userId: user.id,
          totalMinor: 15000,
          currency: 'USD',
          seatCount: 2,
          lateRecovered: false,
        },
      },
      {
        eventType: 'booking.expired',
        payload: {
          bookingId: crypto.randomUUID(),
          userId: user.id,
          totalMinor: 5000,
          currency: 'USD',
        },
      },
      {
        eventType: 'payment.succeeded',
        payload: {
          paymentId: crypto.randomUUID(),
          bookingId: crypto.randomUUID(),
          userId: user.id,
          amountMinor: 15000,
          currency: 'USD',
        },
      },
      {
        eventType: 'payment.failed',
        payload: {
          paymentId: crypto.randomUUID(),
          bookingId: crypto.randomUUID(),
          userId: user.id,
          amountMinor: 5000,
          currency: 'USD',
          reason: 'Insufficient funds',
        },
      },
      {
        eventType: 'payment.refunded',
        payload: {
          paymentId: crypto.randomUUID(),
          bookingId: crypto.randomUUID(),
          userId: user.id,
          refundedMinor: 5000,
          currency: 'USD',
          reason: 'Late payment auto refund',
          action: 'LATE_PAYMENT_AUTO_REFUNDED',
        },
      },
    ];

    const firstOutboxId = crypto.randomUUID();
    for (const [index, ev] of domainEvents.entries()) {
      const outboxEventId = index === 0 ? firstOutboxId : crypto.randomUUID();
      const res = await service.processDomainEvent({
        rawMessage: { id: outboxEventId, eventType: ev.eventType, payload: ev.payload },
        isRetryDelivery: false,
        isRedelivered: false,
      });
      expect(res.status).toBe('SENT');
      createdNotificationIds.push(res.notificationId);
    }

    expect(sentMessages).toHaveLength(5);

    const firstEvent = domainEvents[0]!;
    // Duplicate delivery for the first outboxEventId MUST be skipped cleanly
    const dupRes = await service.processDomainEvent({
      rawMessage: {
        id: firstOutboxId,
        eventType: firstEvent.eventType,
        payload: firstEvent.payload,
      },
      isRetryDelivery: false,
      isRedelivered: false,
    });
    expect(dupRes.status).toBe('DEDUPLICATED');
    expect(sentMessages).toHaveLength(5);

    // Non-existent user or malformed payload must throw NonRetryableNotificationError
    await expect(
      service.processDomainEvent({
        rawMessage: {
          id: crypto.randomUUID(),
          eventType: 'booking.confirmed',
          payload: { userId: crypto.randomUUID() },
        },
        isRetryDelivery: false,
        isRedelivered: false,
      }),
    ).rejects.toThrow(NonRetryableNotificationError);

    await expect(
      service.processDomainEvent({
        rawMessage: { invalid: true },
        isRetryDelivery: false,
        isRedelivered: false,
      }),
    ).rejects.toThrow(NonRetryableNotificationError);
  });

  it('isolates organizer notifications to their own events while keeping admin platform-wide', async () => {
    const app = createApp({ env, prisma });
    const [orgAId, orgBId, custId, adminId] = [
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
    ];
    const passwordHash = await hashPassword('NotifIsolation123!', env.BCRYPT_ROUNDS);

    await prisma.user.createMany({
      data: [
        {
          id: orgAId,
          email: `notif-orga-${orgAId}@eventx.test`,
          passwordHash,
          fullName: 'Organizer A',
          role: PrismaUserRole.ORGANIZER,
        },
        {
          id: orgBId,
          email: `notif-orgb-${orgBId}@eventx.test`,
          passwordHash,
          fullName: 'Organizer B',
          role: PrismaUserRole.ORGANIZER,
        },
        {
          id: custId,
          email: `notif-cust-${custId}@eventx.test`,
          passwordHash,
          fullName: 'Customer',
          role: PrismaUserRole.CUSTOMER,
        },
        {
          id: adminId,
          email: `notif-admin-${adminId}@eventx.test`,
          passwordHash,
          fullName: 'Admin',
          role: PrismaUserRole.ADMIN,
        },
      ],
    });
    createdUserIds.push(orgAId, orgBId, custId, adminId);

    const venueAId = crypto.randomUUID();
    const venueBId = crypto.randomUUID();
    await prisma.venue.createMany({
      data: [
        {
          id: venueAId,
          ownerId: orgAId,
          name: 'Venue A',
          city: 'Mumbai',
          address: '1 Street',
          totalCapacity: 50,
        },
        {
          id: venueBId,
          ownerId: orgBId,
          name: 'Venue B',
          city: 'Delhi',
          address: '2 Street',
          totalCapacity: 50,
        },
      ],
    });

    const eventAId = crypto.randomUUID();
    const eventBId = crypto.randomUUID();
    const startsAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const endsAt = new Date(Date.now() + 26 * 60 * 60 * 1000);
    await prisma.event.createMany({
      data: [
        {
          id: eventAId,
          organizerId: orgAId,
          venueId: venueAId,
          title: 'Org A Concert',
          slug: `org-a-concert-${eventAId.slice(0, 8)}`,
          description: 'Organizer A event',
          category: 'Concert',
          startsAt,
          endsAt,
        },
        {
          id: eventBId,
          organizerId: orgBId,
          venueId: venueBId,
          title: 'Org B Concert',
          slug: `org-b-concert-${eventBId.slice(0, 8)}`,
          description: 'Organizer B event',
          category: 'Concert',
          startsAt,
          endsAt,
        },
      ],
    });

    const notifAId = crypto.randomUUID();
    const notifBId = crypto.randomUUID();
    createdNotificationIds.push(notifAId, notifBId);

    await prisma.notification.createMany({
      data: [
        {
          id: notifAId,
          outboxEventId: crypto.randomUUID(),
          userId: custId,
          eventId: eventAId,
          recipientEmail: `notif-cust-${custId}@eventx.test`,
          eventType: 'booking.confirmed',
          subject: 'Booking confirmed for Org A Concert',
          body: 'Ticket confirmed for Org A Concert',
          status: PrismaNotificationStatus.SENT,
        },
        {
          id: notifBId,
          outboxEventId: crypto.randomUUID(),
          userId: custId,
          eventId: eventBId,
          recipientEmail: `notif-cust-${custId}@eventx.test`,
          eventType: 'booking.confirmed',
          subject: 'Booking confirmed for Org B Concert',
          body: 'Ticket confirmed for Org B Concert',
          status: PrismaNotificationStatus.SENT,
        },
      ],
    });

    const orgAToken = signAccessToken(
      { userId: orgAId, role: UserRole.ORGANIZER },
      env.JWT_ACCESS_SECRET,
      env.JWT_ACCESS_TTL,
    );
    const orgBToken = signAccessToken(
      { userId: orgBId, role: UserRole.ORGANIZER },
      env.JWT_ACCESS_SECRET,
      env.JWT_ACCESS_TTL,
    );
    const adminToken = signAccessToken(
      { userId: adminId, role: UserRole.ADMIN },
      env.JWT_ACCESS_SECRET,
      env.JWT_ACCESS_TTL,
    );

    const [resA, resB, resAdmin] = await Promise.all([
      request(app)
        .get('/api/v1/notifications?limit=50')
        .set('Authorization', `Bearer ${orgAToken}`),
      request(app)
        .get('/api/v1/notifications?limit=50')
        .set('Authorization', `Bearer ${orgBToken}`),
      request(app)
        .get('/api/v1/notifications?limit=50')
        .set('Authorization', `Bearer ${adminToken}`),
    ]);

    expect(resA.status).toBe(200);
    const idsA = (resA.body.data as NotificationDto[]).map((n) => n.id);
    expect(idsA).toContain(notifAId);
    expect(idsA).not.toContain(notifBId);

    expect(resB.status).toBe(200);
    const idsB = (resB.body.data as NotificationDto[]).map((n) => n.id);
    expect(idsB).toContain(notifBId);
    expect(idsB).not.toContain(notifAId);

    expect(resAdmin.status).toBe(200);
    const idsAdmin = (resAdmin.body.data as NotificationDto[]).map((n) => n.id);
    expect(idsAdmin).toContain(notifAId);
    expect(idsAdmin).toContain(notifBId);

    // Cleanup events and venues created in this test
    await prisma.notification.deleteMany({ where: { id: { in: [notifAId, notifBId] } } });
    await prisma.event.deleteMany({ where: { id: { in: [eventAId, eventBId] } } });
    await prisma.venue.deleteMany({ where: { id: { in: [venueAId, venueBId] } } });
  });
});
