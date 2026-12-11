import { describe, expect, it } from 'vitest';
import { parseEnv } from './env';

describe('parseEnv', () => {
  const validEnv = {
    NODE_ENV: 'test',
    API_PORT: '4000',
    LOG_LEVEL: 'silent',
    CORS_ORIGIN: 'http://localhost:3000',
    DATABASE_URL: 'postgresql://eventx:pw@localhost:5433/eventx',
    REDIS_URL: 'redis://localhost:6379',
    RABBITMQ_URL: 'amqp://eventx:pw@localhost:5672',
    JWT_ACCESS_SECRET: 'test-jwt-access-secret-minimum-32-chars',
    JWT_ACCESS_TTL: '15m',
    REFRESH_TOKEN_TTL_DAYS: '7',
    BCRYPT_ROUNDS: '4',
  };

  it('parses valid environment configuration', () => {
    const parsed = parseEnv(validEnv);
    expect(parsed.API_PORT).toBe(4000);
    expect(parsed.NODE_ENV).toBe('test');
    expect(parsed.REFRESH_TOKEN_TTL_DAYS).toBe(7);
    expect(parsed.BCRYPT_ROUNDS).toBe(4);
    expect(parsed.RESERVATION_HOLD_TTL_SECONDS).toBe(600);
    expect(parsed.HOLD_EXPIRY_SWEEP_INTERVAL_MS).toBe(15_000);
    expect(parsed.PAYMENT_PROVIDER).toBe('sandbox');
    expect(parsed.PAYMENT_WEBHOOK_TOLERANCE_SECONDS).toBe(300);
    expect(parsed.OUTBOX_POLL_INTERVAL_MS).toBe(2_000);
    expect(parsed.NOTIFICATION_MAX_RETRIES).toBe(3);
    expect(parsed.NOTIFICATION_RETRY_DELAY_MS).toBe(5_000);
    expect(parsed.EVENT_CACHE_TTL_SECONDS).toBe(120);
    expect(parsed.EVENT_LIST_CACHE_TTL_SECONDS).toBe(60);
    expect(parsed.POPULAR_EVENTS_CACHE_TTL_SECONDS).toBe(180);
    expect(parsed.ANALYTICS_CACHE_TTL_SECONDS).toBe(30);
    expect(parsed.INSTANCE_ID.length).toBeGreaterThan(0);
    expect(parsed.TRUST_PROXY).toBe(1);
    expect(parsed.DB_CONNECTION_LIMIT).toBe(15);
    expect(parsed.DB_POOL_TIMEOUT_SECONDS).toBe(10);
    expect(parsed.EXTERNAL_CALL_TIMEOUT_MS).toBe(5_000);
    expect(parsed.CIRCUIT_BREAKER_FAILURE_THRESHOLD).toBe(5);
    expect(parsed.CIRCUIT_BREAKER_RESET_MS).toBe(30_000);
  });

  it('throws descriptive error when required variables or secrets are invalid', () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        DATABASE_URL: 'mysql://invalid',
        API_PORT: '99999',
        JWT_ACCESS_SECRET: 'too-short',
      }),
    ).toThrow(/Invalid environment configuration/);
  });
});
