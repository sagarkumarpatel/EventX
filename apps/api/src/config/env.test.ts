import { describe, expect, it } from 'vitest';
import { parseEnv } from './env';

describe('parseEnv', () => {
  const validEnv = {
    NODE_ENV: 'test',
    API_PORT: '4000',
    LOG_LEVEL: 'silent',
    CORS_ORIGIN: 'http://localhost:3000',
    DATABASE_URL: 'postgresql://eventx:pw@localhost:5432/eventx',
    REDIS_URL: 'redis://localhost:6379',
    RABBITMQ_URL: 'amqp://eventx:pw@localhost:5672',
  };

  it('parses valid environment configuration', () => {
    const parsed = parseEnv(validEnv);
    expect(parsed.API_PORT).toBe(4000);
    expect(parsed.NODE_ENV).toBe('test');
  });

  it('throws descriptive error when required variables are invalid or missing', () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        DATABASE_URL: 'mysql://invalid',
        API_PORT: '99999',
      }),
    ).toThrow(/Invalid environment configuration/);
  });
});
