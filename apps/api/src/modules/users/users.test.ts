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

function resolveTestDatabaseUrl(): string {
  const rootEnv = path.resolve(__dirname, '../../../../../.env');
  if (fs.existsSync(rootEnv)) {
    dotenv.config({ path: rootEnv });
  }
  return (
    process.env.DATABASE_URL ??
    'postgresql://eventx:eventx_local_dev_pw@localhost:5433/eventx?schema=public'
  );
}

describe('Users & RBAC module integration (PostgreSQL)', () => {
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];

  const testEnv: AppEnv = {
    NODE_ENV: 'test',
    API_PORT: 4000,
    LOG_LEVEL: 'silent',
    CORS_ORIGIN: 'http://localhost:3000',
    DATABASE_URL: resolveTestDatabaseUrl(),
    REDIS_URL: 'redis://localhost:6379',
    RABBITMQ_URL: 'amqp://eventx:pw@localhost:5672',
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
    INSTANCE_ID: 'api-test',
    TRUST_PROXY: 1,
    DB_CONNECTION_LIMIT: 15,
    DB_POOL_TIMEOUT_SECONDS: 10,
    EXTERNAL_CALL_TIMEOUT_MS: 5_000,
    CIRCUIT_BREAKER_FAILURE_THRESHOLD: 5,
    CIRCUIT_BREAKER_RESET_MS: 30_000,
  };

  beforeAll(() => {
    prisma = createPrismaClient(testEnv.DATABASE_URL);
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await prisma.$disconnect();
  });

  it('requires authentication on GET /api/v1/users/me and updates profile & password', async () => {
    const app = createApp({ env: testEnv, prisma });
    const email = `profile-${crypto.randomUUID()}@eventx.test`;

    const unauth = await request(app).get('/api/v1/users/me');
    expect(unauth.status).toBe(401);

    const reg = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'OldPassword1',
      fullName: 'Initial Name',
    });
    const userId = reg.body.data.user.id as string;
    const accessToken = reg.body.data.accessToken as string;
    createdUserIds.push(userId);

    const meRes = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data).toMatchObject({
      id: userId,
      email,
      fullName: 'Initial Name',
      role: 'CUSTOMER',
    });

    const wrongCurrent = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        currentPassword: 'WrongPassword1',
        newPassword: 'NewPassword2',
      });
    expect(wrongCurrent.status).toBe(401);

    const patchRes = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        fullName: 'Updated Name',
        currentPassword: 'OldPassword1',
        newPassword: 'NewPassword2',
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.fullName).toBe('Updated Name');

    const newLogin = await request(app).post('/api/v1/auth/login').send({
      email,
      password: 'NewPassword2',
    });
    expect(newLogin.status).toBe(200);
  });

  it('enforces ADMIN-only RBAC on GET /api/v1/users', async () => {
    const app = createApp({ env: testEnv, prisma });

    const customerEmail = `cust-${crypto.randomUUID()}@eventx.test`;
    const customerReg = await request(app).post('/api/v1/auth/register').send({
      email: customerEmail,
      password: 'Password123',
      fullName: 'Regular Customer',
    });
    createdUserIds.push(customerReg.body.data.user.id as string);
    const customerToken = customerReg.body.data.accessToken as string;

    const denied = await request(app)
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');

    const adminEmail = `admin-${crypto.randomUUID()}@eventx.test`;
    const adminReg = await request(app).post('/api/v1/auth/register').send({
      email: adminEmail,
      password: 'Password123',
      fullName: 'Platform Admin',
    });
    const adminId = adminReg.body.data.user.id as string;
    createdUserIds.push(adminId);

    await prisma.user.update({
      where: { id: adminId },
      data: { role: PrismaUserRole.ADMIN },
    });

    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      email: adminEmail,
      password: 'Password123',
    });
    const adminToken = adminLogin.body.data.accessToken as string;

    const okList = await request(app)
      .get('/api/v1/users?page=1&limit=10')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(okList.status).toBe(200);
    expect(Array.isArray(okList.body.data)).toBe(true);
    expect(okList.body.meta).toMatchObject({
      page: 1,
      limit: 10,
    });
  });
});
