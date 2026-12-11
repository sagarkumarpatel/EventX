import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import pino from 'pino';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { parseEnv, type AppEnv } from '../config/env';
import { createPrismaClient } from '../infrastructure/prisma';
import { createRedisClient } from '../infrastructure/redis';
import { createRateLimiter, type RedisRateLimitClient } from './rate-limit';

const silentLogger = pino({ level: 'silent' });

function resolveTestEnv(instanceId: string): AppEnv {
  const rootEnv = path.resolve(__dirname, '../../../../.env');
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
    JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET ?? 'rate-limit-test-secret-minimum-32-chars',
    INSTANCE_ID: instanceId,
    TRUST_PROXY: '1',
  });
}

describe('createRateLimiter', () => {
  it('returns 429 RATE_LIMIT_EXCEEDED after exceeding max requests', async () => {
    let counter = 0;
    const mockRedis: RedisRateLimitClient = {
      status: 'ready',
      eval: vi.fn(async () => {
        counter += 1;
        return [counter, 60_000];
      }),
      decr: vi.fn(async () => 0),
      del: vi.fn(async () => 1),
    };

    const app = express();
    app.use(
      '/login',
      createRateLimiter({ windowMs: 60_000, max: 2, redis: mockRedis, logger: silentLogger }),
    );
    app.post('/login', (_req, res) => res.status(200).json({ ok: true }));

    const first = await request(app).post('/login');
    const second = await request(app).post('/login');
    const third = await request(app).post('/login');

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
    expect(third.body).toMatchObject({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
      },
    });
  });

  it('fails open gracefully when Redis throws an error', async () => {
    const failingRedis: RedisRateLimitClient = {
      status: 'reconnecting',
      eval: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
      decr: vi.fn().mockResolvedValue(0),
      del: vi.fn().mockResolvedValue(0),
    };

    const app = express();
    app.use(
      '/login',
      createRateLimiter({ windowMs: 60_000, max: 2, redis: failingRedis, logger: silentLogger }),
    );
    app.post('/login', (_req, res) => res.status(200).json({ ok: true }));

    const res = await request(app).post('/login');
    expect(res.status).toBe(200);
  });
});

describe('Cross-instance Redis rate limiting & proxy identity (Redis)', () => {
  const createdKeys: string[] = [];
  const redisClients: Array<ReturnType<typeof createRedisClient>> = [];
  const envA = resolveTestEnv('api-instance-a');
  const envB = resolveTestEnv('api-instance-b');
  const prisma = createPrismaClient(envA.DATABASE_URL);

  afterAll(async () => {
    const cleaner = redisClients[0];
    if (cleaner && createdKeys.length > 0 && cleaner.status === 'ready') {
      await cleaner.del(...createdKeys);
    }
    for (const client of redisClients) {
      if (client.status !== 'wait' && client.status !== 'end') {
        try {
          await client.quit();
        } catch {
          // Ignore quit errors on teardown
        }
      }
    }
    await prisma.$disconnect();
  });

  it('enforces shared quota across multiple Express instances behind Nginx using X-Forwarded-For', async () => {
    const redisA = createRedisClient(envA.REDIS_URL, silentLogger);
    const redisB = createRedisClient(envB.REDIS_URL, silentLogger);
    redisClients.push(redisA, redisB);
    await Promise.all([redisA.connect(), redisB.connect()]);

    const clientIpPrimary = `203.0.113.${Math.floor(Math.random() * 200) + 10}`;
    const clientIpSecondary = `198.51.100.${Math.floor(Math.random() * 200) + 10}`;
    createdKeys.push(`rl:write:${clientIpPrimary}`, `rl:write:${clientIpSecondary}`);
    await redisA.del(`rl:write:${clientIpPrimary}`, `rl:write:${clientIpSecondary}`);

    const appA = createApp({
      env: envA,
      logger: silentLogger,
      prisma,
      redis: redisA,
      apiRateLimitMax: 3,
    });
    const appB = createApp({
      env: envB,
      logger: silentLogger,
      prisma,
      redis: redisB,
      apiRateLimitMax: 3,
    });

    const healthA = await request(appA).get('/health');
    const healthB = await request(appB).get('/health');
    expect(healthA.headers['x-instance-id']).toBe('api-instance-a');
    expect(healthA.body.data.instanceId).toBe('api-instance-a');
    expect(healthB.headers['x-instance-id']).toBe('api-instance-b');
    expect(healthB.body.data.instanceId).toBe('api-instance-b');

    // 2 requests hit instance A + 1 request hits instance B -> 3 allowed for clientIpPrimary
    const r1 = await request(appA)
      .post('/api/v1/bookings')
      .set('X-Forwarded-For', clientIpPrimary)
      .send({});
    const r2 = await request(appA)
      .post('/api/v1/bookings')
      .set('X-Forwarded-For', clientIpPrimary)
      .send({});
    const r3 = await request(appB)
      .post('/api/v1/payments/orders')
      .set('X-Forwarded-For', clientIpPrimary)
      .send({});

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(401);

    // 4th request for clientIpPrimary on instance B is rate-limited via shared Redis bucket
    const r4 = await request(appB)
      .post('/api/v1/bookings')
      .set('X-Forwarded-For', clientIpPrimary)
      .send({});
    expect(r4.status).toBe(429);
    expect(r4.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    // Independent client IP is unaffected
    const otherUser = await request(appB)
      .post('/api/v1/bookings')
      .set('X-Forwarded-For', `${clientIpSecondary}, 10.0.0.${crypto.randomInt(2, 250)}`)
      .send({});
    expect(otherUser.status).toBe(401);
  });
});
