import express from 'express';
import pino from 'pino';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createRateLimiter, type RedisRateLimitClient } from './rate-limit';

const silentLogger = pino({ level: 'silent' });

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
