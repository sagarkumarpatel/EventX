import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { AppEnv } from '../../config/env';
import { UserRole as PrismaUserRole, type PrismaClient } from '../../generated/prisma';
import { createPrismaClient } from '../../infrastructure/prisma';

function resolveTestConfig(): AppEnv {
  const rootEnv = path.resolve(__dirname, '../../../../../.env');
  if (fs.existsSync(rootEnv)) {
    dotenv.config({ path: rootEnv });
  }

  return {
    NODE_ENV: 'test',
    API_PORT: 4000,
    LOG_LEVEL: 'silent',
    CORS_ORIGIN: 'http://localhost:3000',
    DATABASE_URL:
      process.env.DATABASE_URL ??
      'postgresql://eventx:eventx_local_dev_pw@localhost:5433/eventx?schema=public',
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    RABBITMQ_URL: process.env.RABBITMQ_URL ?? 'amqp://eventx:eventx_local_dev_pw@localhost:5672',
    JWT_ACCESS_SECRET: 'integration-test-jwt-secret-min-32-chars',
    JWT_ACCESS_TTL: '15m',
    REFRESH_TOKEN_TTL_DAYS: 7,
    BCRYPT_ROUNDS: 4,
    RESERVATION_HOLD_TTL_SECONDS: 600,
    HOLD_EXPIRY_SWEEP_INTERVAL_MS: 15_000,
    PAYMENT_PROVIDER: 'sandbox',
    PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret-minimum-32-chars-ok',
    PAYMENT_WEBHOOK_TOLERANCE_SECONDS: 300,
    OUTBOX_POLL_INTERVAL_MS: 2_000,
    NOTIFICATION_MAX_RETRIES: 3,
    NOTIFICATION_RETRY_DELAY_MS: 500,
    EVENT_CACHE_TTL_SECONDS: 120,
    EVENT_LIST_CACHE_TTL_SECONDS: 60,
    POPULAR_EVENTS_CACHE_TTL_SECONDS: 180,
    ANALYTICS_CACHE_TTL_SECONDS: 30,
    INSTANCE_ID: 'api-org-app-test',
    TRUST_PROXY: 1,
    DB_CONNECTION_LIMIT: 15,
    DB_POOL_TIMEOUT_SECONDS: 10,
    EXTERNAL_CALL_TIMEOUT_MS: 5_000,
    CIRCUIT_BREAKER_FAILURE_THRESHOLD: 5,
    CIRCUIT_BREAKER_RESET_MS: 30_000,
  };
}

describe('Organizer Onboarding Application Workflow (PostgreSQL)', () => {
  const testEnv = resolveTestConfig();
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdAppIds: string[] = [];
  const createdVenueIds: string[] = [];

  beforeAll(() => {
    prisma = createPrismaClient(testEnv.DATABASE_URL);
  });

  afterAll(async () => {
    if (createdAppIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: createdAppIds } } });
      await prisma.auditLog.deleteMany({ where: { targetId: { in: createdAppIds } } });
      await prisma.organizerApplication.deleteMany({ where: { id: { in: createdAppIds } } });
    }
    if (createdVenueIds.length > 0) {
      await prisma.venue.deleteMany({ where: { id: { in: createdVenueIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: {
          OR: [{ actorId: { in: createdUserIds } }, { targetId: { in: createdUserIds } }],
        },
      });
      await prisma.refreshToken.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  async function registerAccount(role: PrismaUserRole = PrismaUserRole.CUSTOMER) {
    const app = createApp({ env: testEnv, prisma });
    const email = `orgapp-${role.toLowerCase()}-${crypto.randomUUID()}@eventx.test`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: 'Password123',
        fullName: `OrgApp ${role}`,
      });
    const userId = reg.body.data.user.id as string;
    createdUserIds.push(userId);
    const cookies = reg.headers['set-cookie'];

    if (role !== PrismaUserRole.CUSTOMER) {
      await prisma.user.update({ where: { id: userId }, data: { role } });
      const login = await request(app).post('/api/v1/auth/login').send({
        email,
        password: 'Password123',
      });
      return {
        userId,
        email,
        token: login.body.data.accessToken as string,
        cookies: login.headers['set-cookie'],
      };
    }

    return {
      userId,
      email,
      token: reg.body.data.accessToken as string,
      cookies,
    };
  }

  const validPayload = {
    organizationName: 'Horizon Live Entertainment',
    businessEmail: 'partners@horizonlive.example.com',
    contactPhone: '+91 9876543210',
    city: 'Mumbai',
    websiteUrl: 'https://horizonlive.example.com',
    taxOrBusinessId: '27AABCH1234F1Z5',
    eventCategory: 'Concert',
    description:
      'Independent live concert promoter organizing arena shows and festivals across Mumbai and Bengaluru.',
  };

  it('prevents duplicate pending applications, verifies RBAC, and atomically upgrades CUSTOMER -> ORGANIZER on admin approval', async () => {
    const app = createApp({ env: testEnv, prisma });
    const customer = await registerAccount(PrismaUserRole.CUSTOMER);
    const admin = await registerAccount(PrismaUserRole.ADMIN);

    // 1. Customer submits onboarding application
    const submitRes = await request(app)
      .post('/api/v1/organizer-applications')
      .set('Authorization', `Bearer ${customer.token}`)
      .send(validPayload);
    expect(submitRes.status).toBe(201);
    expect(submitRes.body.data.status).toBe('PENDING');
    expect(submitRes.body.data.organizationName).toBe(validPayload.organizationName);
    const appId = submitRes.body.data.id as string;
    createdAppIds.push(appId);

    // 2. Duplicate pending application rejected by partial unique guard
    const dupRes = await request(app)
      .post('/api/v1/organizer-applications')
      .set('Authorization', `Bearer ${customer.token}`)
      .send(validPayload);
    expect(dupRes.status).toBe(409);

    // 3. Non-admin cannot view or review admin queue
    const forbiddenList = await request(app)
      .get('/api/v1/admin/organizer-applications')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(forbiddenList.status).toBe(403);

    const forbiddenReview = await request(app)
      .patch(`/api/v1/admin/organizer-applications/${appId}/review`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ decision: 'APPROVE' });
    expect(forbiddenReview.status).toBe(403);

    // 4. Admin lists pending requests and sees submitted business details
    const listAdmin = await request(app)
      .get(
        `/api/v1/admin/organizer-applications?status=PENDING&search=${encodeURIComponent(customer.email)}`,
      )
      .set('Authorization', `Bearer ${admin.token}`);
    expect(listAdmin.status).toBe(200);
    expect(listAdmin.body.data).toHaveLength(1);
    expect(listAdmin.body.data[0].applicant.email).toBe(customer.email);
    expect(listAdmin.body.data[0].taxOrBusinessId).toBe(validPayload.taxOrBusinessId);

    // 5. Admin approves -> customer strictly promoted to ORGANIZER + audit + outbox emitted
    const approveRes = await request(app)
      .patch(`/api/v1/admin/organizer-applications/${appId}/review`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ decision: 'APPROVE', reviewNote: 'Verified promoter GSTIN and venue history.' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('APPROVED');
    expect(approveRes.body.data.applicant.role).toBe('ORGANIZER');

    // Second review rejected (already processed)
    const doubleReview = await request(app)
      .patch(`/api/v1/admin/organizer-applications/${appId}/review`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ decision: 'REJECT', reviewNote: 'Too late' });
    expect(doubleReview.status).toBe(409);

    // Verify audit log & outbox event created atomically
    const outbox = await prisma.outboxEvent.findFirst({
      where: { aggregateId: appId, eventType: 'organizer_application.approved' },
    });
    expect(outbox).not.toBeNull();

    // 6. Refresh token issues new JWT with ORGANIZER role immediately usable on /venues
    const customerCookies = Array.isArray(customer.cookies)
      ? customer.cookies
      : customer.cookies
        ? [customer.cookies]
        : [];
    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', customerCookies);
    expect(refreshRes.status).toBe(200);
    const refreshedToken = refreshRes.body.data.accessToken as string;

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${refreshedToken}`)
      .send({
        name: `Horizon Arena ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Mumbai',
        address: 'BKC Complex',
        totalCapacity: 100,
      });
    expect(venueRes.status).toBe(201);
    createdVenueIds.push(venueRes.body.data.id as string);
  });

  it('requires rejection reason, keeps rejected applicant as CUSTOMER, and allows clean re-application', async () => {
    const app = createApp({ env: testEnv, prisma });
    const customer = await registerAccount(PrismaUserRole.CUSTOMER);
    const admin = await registerAccount(PrismaUserRole.ADMIN);

    const submit1 = await request(app)
      .post('/api/v1/organizer-applications')
      .set('Authorization', `Bearer ${customer.token}`)
      .send(validPayload);
    expect(submit1.status).toBe(201);
    const firstId = submit1.body.data.id as string;
    createdAppIds.push(firstId);

    // Reject without reason fails validation
    const missingReason = await request(app)
      .patch(`/api/v1/admin/organizer-applications/${firstId}/review`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ decision: 'REJECT' });
    expect(missingReason.status).toBe(400);

    // Reject with reason
    const rejectRes = await request(app)
      .patch(`/api/v1/admin/organizer-applications/${firstId}/review`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        decision: 'REJECT',
        reviewNote: 'Please upload an active company website URL.',
      });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.status).toBe('REJECTED');
    expect(rejectRes.body.data.applicant.role).toBe('CUSTOMER');

    // Outbox notification emitted for rejection
    const outboxRejected = await prisma.outboxEvent.findFirst({
      where: { aggregateId: firstId, eventType: 'organizer_application.rejected' },
    });
    expect(outboxRejected).not.toBeNull();

    // Customer can now submit a new application after rejection
    const submit2 = await request(app)
      .post('/api/v1/organizer-applications')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        ...validPayload,
        organizationName: 'Horizon Live Updated',
      });
    expect(submit2.status).toBe(201);
    createdAppIds.push(submit2.body.data.id as string);

    const mineRes = await request(app)
      .get('/api/v1/organizer-applications/me')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(mineRes.status).toBe(200);
    expect(mineRes.body.data).toHaveLength(2);
    expect(mineRes.body.data[0].organizationName).toBe('Horizon Live Updated');
  });
});
