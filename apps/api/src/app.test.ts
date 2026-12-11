import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { AppEnv } from './config/env';

const testEnv: AppEnv = {
  NODE_ENV: 'test',
  API_PORT: 4000,
  LOG_LEVEL: 'silent',
  CORS_ORIGIN: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://eventx:pw@localhost:5433/eventx',
  REDIS_URL: 'redis://localhost:6379',
  RABBITMQ_URL: 'amqp://eventx:pw@localhost:5672',
  JWT_ACCESS_SECRET: 'test-jwt-access-secret-minimum-32-chars',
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

describe('EventX API core endpoints & middleware', () => {
  it('returns 200 and X-Request-Id on GET /health', async () => {
    const app = createApp({ env: testEnv });

    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.headers['x-request-id']).toBeTruthy();
    expect(response.body).toMatchObject({
      success: true,
      data: {
        status: 'ok',
        service: 'eventx-api',
      },
    });
  });

  it('echoes caller-supplied X-Request-Id header', async () => {
    const app = createApp({ env: testEnv });
    const response = await request(app).get('/api/v1/health').set('x-request-id', 'trace-123');

    expect(response.status).toBe(200);
    expect(response.headers['x-request-id']).toBe('trace-123');
    expect(response.body.requestId).toBe('trace-123');
  });

  it('returns 200 on GET /ready when all dependencies are up', async () => {
    const app = createApp({
      env: testEnv,
      readinessProbes: {
        postgres: async () => 'up',
        redis: async () => 'up',
        rabbitmq: async () => 'up',
      },
    });

    const response = await request(app).get('/ready');

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      status: 'ok',
      checks: {
        postgres: 'up',
        redis: 'up',
        rabbitmq: 'up',
      },
    });
  });

  it('returns 503 degraded on GET /ready when any dependency is down', async () => {
    const app = createApp({
      env: testEnv,
      readinessProbes: {
        postgres: async () => 'up',
        redis: async () => 'down',
        rabbitmq: async () => 'up',
      },
    });

    const response = await request(app).get('/api/v1/ready');

    expect(response.status).toBe(503);
    expect(response.body.data).toMatchObject({
      status: 'degraded',
      checks: {
        postgres: 'up',
        redis: 'down',
        rabbitmq: 'up',
      },
    });
  });

  it('returns standardized 404 ApiErrorResponse for unknown routes', async () => {
    const app = createApp({ env: testEnv });

    const response = await request(app).get('/api/v1/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'NOT_FOUND',
      },
    });
  });

  it('returns 400 INVALID_JSON on malformed JSON payload', async () => {
    const app = createApp({ env: testEnv });

    const response = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body',
      },
    });
  });
});
