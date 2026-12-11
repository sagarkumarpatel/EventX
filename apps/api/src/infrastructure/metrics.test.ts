import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../config/env';
import { RedisCacheService } from './cache';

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
  INSTANCE_ID: 'api-metrics-test',
  TRUST_PROXY: 1,
  DB_CONNECTION_LIMIT: 15,
  DB_POOL_TIMEOUT_SECONDS: 10,
  EXTERNAL_CALL_TIMEOUT_MS: 5_000,
  CIRCUIT_BREAKER_FAILURE_THRESHOLD: 5,
  CIRCUIT_BREAKER_RESET_MS: 30_000,
};

describe('Prometheus /metrics endpoint', () => {
  it('exposes HTTP request counters, latency histograms, cache gauges, and draining state', async () => {
    const cacheService = new RedisCacheService({
      status: 'ready',
      get: async () => '{"ok":true}',
      set: async () => 'OK',
      del: async () => 1,
      incr: async () => 2,
    });
    await cacheService.getJson('sample:key');

    let draining = false;
    const app = createApp({
      env: testEnv,
      cacheService,
      isDraining: () => draining,
    });

    await request(app).get('/health');
    await request(app).get('/api/v1/nonexistent-route');

    const res1 = await request(app).get('/metrics');
    expect(res1.status).toBe(200);
    expect(res1.headers['content-type']).toContain('text/plain');
    expect(res1.text).toContain('eventx_http_requests_total');
    expect(res1.text).toContain('route="/health"');
    expect(res1.text).toContain('route="UNMATCHED"');
    expect(res1.text).toContain('instance_id="api-metrics-test"');
    expect(res1.text).toContain('eventx_http_request_duration_seconds_bucket');
    expect(res1.text).toContain('eventx_cache_hits_total{instance_id="api-metrics-test"} 1');
    expect(res1.text).toContain('eventx_cache_hit_ratio{instance_id="api-metrics-test"} 1');
    expect(res1.text).toContain('eventx_app_draining{instance_id="api-metrics-test"} 0');

    draining = true;
    const res2 = await request(app).get('/api/v1/metrics');
    expect(res2.status).toBe(200);
    expect(res2.text).toContain('eventx_app_draining{instance_id="api-metrics-test"} 1');
  });
});
