import crypto from 'node:crypto';
import { UserRole } from '@eventx/shared-types';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { AppEnv } from '../../config/env';
import { signAccessToken } from '../../shared/jwt';
import { createLogger } from '../../shared/logger';

function createTestEnv(overrides: Partial<AppEnv> = {}): AppEnv {
  return {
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
    CLOUDINARY_CLOUD_NAME: 'demo-cloud',
    CLOUDINARY_API_KEY: '123456789012345',
    CLOUDINARY_API_SECRET: 'super-secret-cloudinary-key',
    CLOUDINARY_UPLOAD_FOLDER: 'eventx/events',
    ...overrides,
  };
}

describe('Uploads API — Cloudinary Signature', () => {
  const logger = createLogger('silent');

  it('rejects unauthenticated requests with 401', async () => {
    const app = createApp({ env: createTestEnv(), logger });
    const res = await request(app).post('/api/v1/uploads/cloudinary-signature');
    expect(res.status).toBe(401);
  });

  it('rejects CUSTOMER and ADMIN roles with 403', async () => {
    const env = createTestEnv();
    const app = createApp({ env, logger });

    const customerToken = signAccessToken(
      { userId: '11111111-1111-4111-8111-111111111111', role: UserRole.CUSTOMER },
      env.JWT_ACCESS_SECRET,
      '15m',
    );
    const adminToken = signAccessToken(
      { userId: '22222222-2222-4222-8222-222222222222', role: UserRole.ADMIN },
      env.JWT_ACCESS_SECRET,
      '15m',
    );

    const customerRes = await request(app)
      .post('/api/v1/uploads/cloudinary-signature')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(customerRes.status).toBe(403);

    const adminRes = await request(app)
      .post('/api/v1/uploads/cloudinary-signature')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(403);
  });

  it('returns 503 when Cloudinary credentials are not configured', async () => {
    const env = createTestEnv({
      CLOUDINARY_CLOUD_NAME: '',
      CLOUDINARY_API_KEY: '',
      CLOUDINARY_API_SECRET: '',
    });
    const app = createApp({ env, logger });

    const organizerToken = signAccessToken(
      { userId: '33333333-3333-4333-8333-333333333333', role: UserRole.ORGANIZER },
      env.JWT_ACCESS_SECRET,
      '15m',
    );

    const res = await request(app)
      .post('/api/v1/uploads/cloudinary-signature')
      .set('Authorization', `Bearer ${organizerToken}`);

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
  });

  it('returns a valid SHA-1 Cloudinary signature for ORGANIZER', async () => {
    const env = createTestEnv();
    const app = createApp({ env, logger });

    const organizerToken = signAccessToken(
      { userId: '33333333-3333-4333-8333-333333333333', role: UserRole.ORGANIZER },
      env.JWT_ACCESS_SECRET,
      '15m',
    );

    const res = await request(app)
      .post('/api/v1/uploads/cloudinary-signature')
      .set('Authorization', `Bearer ${organizerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      cloudName: 'demo-cloud',
      apiKey: '123456789012345',
      folder: 'eventx/events',
      uploadUrl: 'https://api.cloudinary.com/v1_1/demo-cloud/image/upload',
    });

    const { timestamp, signature, folder } = res.body.data as {
      timestamp: number;
      signature: string;
      folder: string;
    };
    const expectedSignature = crypto
      .createHash('sha1')
      .update(`folder=${folder}&timestamp=${timestamp}${env.CLOUDINARY_API_SECRET}`)
      .digest('hex');

    expect(signature).toBe(expectedSignature);
  });
});
