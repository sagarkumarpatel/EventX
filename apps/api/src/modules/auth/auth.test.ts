import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { AppEnv } from '../../config/env';
import type { PrismaClient } from '../../generated/prisma';
import { createPrismaClient } from '../../infrastructure/prisma';
import { hashToken } from '../../shared/crypto';
import { REFRESH_COOKIE_NAME } from './auth.types';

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

function extractRefreshCookieValue(setCookieHeader: string[] | string | undefined): string {
  const headers = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const matchHeader = headers.find((h) => h.startsWith(`${REFRESH_COOKIE_NAME}=`));
  if (!matchHeader) {
    throw new Error('Expected refresh token Set-Cookie header');
  }
  const cookiePair = matchHeader.split(';')[0] ?? '';
  return decodeURIComponent(cookiePair.slice(`${REFRESH_COOKIE_NAME}=`.length));
}

describe('Auth module integration (PostgreSQL)', () => {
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

  it('registers a new customer, hashes password & refresh token, and rejects duplicates', async () => {
    const app = createApp({ env: testEnv, prisma });
    const email = `reg-${crypto.randomUUID()}@eventx.test`;

    const res = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'Password123',
      fullName: 'Test Customer',
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user.email).toBe(email);
    expect(res.body.data.user.role).toBe('CUSTOMER');
    expect(res.body.data.accessToken).toBeTypeOf('string');
    expect(res.body.data.user.passwordHash).toBeUndefined();

    const userId = res.body.data.user.id as string;
    createdUserIds.push(userId);

    const rawRefreshCookie = extractRefreshCookieValue(res.headers['set-cookie']);
    expect(rawRefreshCookie).toHaveLength(64);

    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      include: { refreshTokens: true },
    });
    expect(dbUser).not.toBeNull();
    expect(dbUser?.passwordHash).not.toBe('Password123');
    expect(dbUser?.refreshTokens).toHaveLength(1);
    expect(dbUser?.refreshTokens[0]?.tokenHash).toBe(hashToken(rawRefreshCookie));
    expect(dbUser?.refreshTokens[0]?.tokenHash).not.toBe(rawRefreshCookie);

    const dupRes = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'Password123',
      fullName: 'Duplicate Customer',
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('CONFLICT');
  });

  it('rejects weak passwords with 400 validation error', async () => {
    const app = createApp({ env: testEnv, prisma });

    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: `weak-${crypto.randomUUID()}@eventx.test`,
        password: 'weak',
        fullName: 'Weak User',
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('logs in valid credentials and rejects invalid credentials', async () => {
    const app = createApp({ env: testEnv, prisma });
    const email = `login-${crypto.randomUUID()}@eventx.test`;

    const reg = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'Password123',
      fullName: 'Login User',
    });
    createdUserIds.push(reg.body.data.user.id as string);

    const okLogin = await request(app).post('/api/v1/auth/login').send({
      email,
      password: 'Password123',
    });
    expect(okLogin.status).toBe(200);
    expect(okLogin.body.data.accessToken).toBeTypeOf('string');
    expect(extractRefreshCookieValue(okLogin.headers['set-cookie'])).toHaveLength(64);

    const wrongPass = await request(app).post('/api/v1/auth/login').send({
      email,
      password: 'WrongPassword123',
    });
    expect(wrongPass.status).toBe(401);
    expect(wrongPass.body.error.code).toBe('UNAUTHORIZED');

    const unknownUser = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: `missing-${crypto.randomUUID()}@eventx.test`,
        password: 'Password123',
      });
    expect(unknownUser.status).toBe(401);
  });

  it('rotates refresh tokens and revokes entire token family on reuse', async () => {
    const app = createApp({ env: testEnv, prisma });
    const email = `rotate-${crypto.randomUUID()}@eventx.test`;

    const reg = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'Password123',
      fullName: 'Rotate User',
    });
    createdUserIds.push(reg.body.data.user.id as string);

    const firstToken = extractRefreshCookieValue(reg.headers['set-cookie']);

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${firstToken}`);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.accessToken).toBeTypeOf('string');

    const secondToken = extractRefreshCookieValue(refreshRes.headers['set-cookie']);
    expect(secondToken).not.toBe(firstToken);

    // Replay the old already-rotated refresh token -> triggers family revocation
    const replayRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${firstToken}`);
    expect(replayRes.status).toBe(401);

    // Now even the legitimate second token in the same family must be revoked
    const afterReuseRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${secondToken}`);
    expect(afterReuseRes.status).toBe(401);
  });

  it('invalidates session on logout', async () => {
    const app = createApp({ env: testEnv, prisma });
    const email = `logout-${crypto.randomUUID()}@eventx.test`;

    const reg = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'Password123',
      fullName: 'Logout User',
    });
    createdUserIds.push(reg.body.data.user.id as string);

    const refreshToken = extractRefreshCookieValue(reg.headers['set-cookie']);

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshToken}`);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.data).toEqual({ loggedOut: true });

    const refreshAfterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshToken}`);
    expect(refreshAfterLogout.status).toBe(401);
  });

  it('rate limits auth endpoints when threshold is exceeded', async () => {
    const app = createApp({ env: testEnv, prisma, authRateLimitMax: 2 });

    const r1 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nope@eventx.test', password: 'Password123' });
    const r2 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nope@eventx.test', password: 'Password123' });
    const r3 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nope@eventx.test', password: 'Password123' });

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
