import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CacheStatsDto, PopularEventDto } from '@eventx/shared-types';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { AppEnv } from '../../config/env';
import { type PrismaClient, UserRole as PrismaUserRole } from '../../generated/prisma';
import { RedisCacheService, type RedisCacheBackend } from '../../infrastructure/cache';
import { createPrismaClient } from '../../infrastructure/prisma';
import { createRedisClient } from '../../infrastructure/redis';
import { hashPassword } from '../../shared/crypto';
import { createLogger } from '../../shared/logger';
import { signAccessToken } from '../../shared/jwt';
import { EVENTS_LIST_VERSION_KEY, EVENTS_POPULAR_VERSION_KEY } from './event-cache';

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
    INSTANCE_ID: 'api-test',
    TRUST_PROXY: 1,
    DB_CONNECTION_LIMIT: 15,
    DB_POOL_TIMEOUT_SECONDS: 10,
    EXTERNAL_CALL_TIMEOUT_MS: 5_000,
    CIRCUIT_BREAKER_FAILURE_THRESHOLD: 5,
    CIRCUIT_BREAKER_RESET_MS: 30_000,
  };
}

describe('Events Redis Caching & Invalidation (PostgreSQL + Redis)', () => {
  const testEnv = resolveTestConfig();
  const silentLogger = createLogger('silent');
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdVenueIds: string[] = [];
  const createdEventIds: string[] = [];
  const createdBookingIds: string[] = [];
  const redisClientsToClose: Array<ReturnType<typeof createRedisClient>> = [];

  beforeAll(() => {
    prisma = createPrismaClient(testEnv.DATABASE_URL);
  });

  afterAll(async () => {
    for (const client of redisClientsToClose) {
      if (client.status !== 'wait' && client.status !== 'end') {
        try {
          await client.quit();
        } catch {
          // Ignore quit errors on teardown
        }
      }
    }

    if (createdBookingIds.length > 0) {
      await prisma.idempotencyKey.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.bookingItem.deleteMany({ where: { bookingId: { in: createdBookingIds } } });
      await prisma.booking.deleteMany({ where: { id: { in: createdBookingIds } } });
    }
    if (createdEventIds.length > 0) {
      await prisma.eventSeat.deleteMany({ where: { eventId: { in: createdEventIds } } });
      await prisma.eventPricingTier.deleteMany({ where: { eventId: { in: createdEventIds } } });
      await prisma.event.deleteMany({ where: { id: { in: createdEventIds } } });
    }
    if (createdVenueIds.length > 0) {
      await prisma.venueSeat.deleteMany({ where: { venueId: { in: createdVenueIds } } });
      await prisma.venue.deleteMany({ where: { id: { in: createdVenueIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('caches event details (id/slug), list, and popular rankings in Redis and invalidates cleanly on event/venue updates', async () => {
    const redis = createRedisClient(testEnv.REDIS_URL, silentLogger);
    redisClientsToClose.push(redis);
    await redis.connect();
    await redis.del(EVENTS_LIST_VERSION_KEY, EVENTS_POPULAR_VERSION_KEY);

    const cacheService = new RedisCacheService(redis, silentLogger);
    const app = createApp({ env: testEnv, prisma, redis, cacheService });

    const passwordHash = await hashPassword('Password123', 4);
    const org = await prisma.user.create({
      data: {
        email: `cache-org-${crypto.randomUUID()}@eventx.test`,
        passwordHash,
        fullName: 'Cache Org',
        role: PrismaUserRole.ORGANIZER,
      },
    });
    const cust = await prisma.user.create({
      data: {
        email: `cache-cust-${crypto.randomUUID()}@eventx.test`,
        passwordHash,
        fullName: 'Cache Cust',
        role: PrismaUserRole.CUSTOMER,
      },
    });
    createdUserIds.push(org.id, cust.id);

    const orgToken = signAccessToken(
      { userId: org.id, role: org.role as unknown as import('@eventx/shared-types').UserRole },
      testEnv.JWT_ACCESS_SECRET,
      testEnv.JWT_ACCESS_TTL,
    );

    const uniqueTag = crypto.randomBytes(4).toString('hex');
    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        name: `Cache Arena ${uniqueTag}`,
        city: 'Bengaluru',
        address: '10 Residency Road',
        totalCapacity: 20,
      });
    expect(venueRes.status).toBe(201);
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        seats: [
          { section: 'VIP', rowLabel: 'A', seatNumber: '1', seatCategory: 'VIP' },
          { section: 'VIP', rowLabel: 'A', seatNumber: '2', seatCategory: 'VIP' },
        ],
      });

    const startsAt = new Date(Date.now() + 48 * 3600_000).toISOString();
    const endsAt = new Date(Date.now() + 52 * 3600_000).toISOString();

    const createEv1 = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        venueId,
        title: `Cache Symphony ${uniqueTag}`,
        description: 'Live orchestral event testing Redis cache hits and invalidation.',
        category: 'Music',
        startsAt,
        endsAt,
      });
    const ev1Id = createEv1.body.data.id as string;
    const ev1Slug = createEv1.body.data.slug as string;
    createdEventIds.push(ev1Id);

    const createEv2 = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        venueId,
        title: `Popular Headliner ${uniqueTag}`,
        description: 'High demand event for ranking verification in Redis.',
        category: 'Music',
        startsAt: new Date(Date.now() + 72 * 3600_000).toISOString(),
        endsAt: new Date(Date.now() + 76 * 3600_000).toISOString(),
      });
    const ev2Id = createEv2.body.data.id as string;
    createdEventIds.push(ev2Id);

    await request(app)
      .post(`/api/v1/events/${ev1Id}/publish`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({ defaultPriceMinor: 5000, currency: 'USD' });
    await request(app)
      .post(`/api/v1/events/${ev2Id}/publish`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({ defaultPriceMinor: 7000, currency: 'USD' });

    // Create 1 confirmed booking on ev2 so ev2 ranks above ev1 in popular query
    const booking = await prisma.booking.create({
      data: {
        userId: cust.id,
        eventId: ev2Id,
        status: 'CONFIRMED',
        totalMinor: 7000,
        currency: 'USD',
        expiresAt: new Date(Date.now() + 600_000),
        confirmedAt: new Date(),
      },
    });
    createdBookingIds.push(booking.id);

    // 1. Detail MISS by ID -> populates both id and slug cache -> HIT by slug
    const detailMiss = await request(app).get(`/api/v1/events/${ev1Id}`);
    expect(detailMiss.status).toBe(200);
    expect(detailMiss.headers['x-cache']).toBe('MISS');

    const detailSlugHit = await request(app).get(`/api/v1/events/${ev1Slug}`);
    expect(detailSlugHit.status).toBe(200);
    expect(detailSlugHit.headers['x-cache']).toBe('HIT');
    expect(detailSlugHit.body.data.title).toBe(`Cache Symphony ${uniqueTag}`);

    // 2. Public list MISS -> HIT
    const listMiss = await request(app).get(`/api/v1/events?q=${uniqueTag}`);
    expect(listMiss.status).toBe(200);
    expect(listMiss.headers['x-cache']).toBe('MISS');
    expect(listMiss.body.data).toHaveLength(2);

    const listHit = await request(app).get(`/api/v1/events?q=${uniqueTag}`);
    expect(listHit.status).toBe(200);
    expect(listHit.headers['x-cache']).toBe('HIT');

    // 3. Popular events MISS -> HIT (ev2 ranked first with bookingCount >= 1)
    const popKey = `events:popular:v${await cacheService.getNamespaceVersion(EVENTS_POPULAR_VERSION_KEY)}:limit:10`;
    await redis.del(popKey);
    const popMiss = await request(app).get('/api/v1/events/popular?limit=10');
    expect(popMiss.status).toBe(200);
    expect(popMiss.headers['x-cache']).toBe('MISS');
    const popItems = popMiss.body.data as PopularEventDto[];
    const ev2Entry = popItems.find((e) => e.id === ev2Id);
    expect(ev2Entry?.bookingCount).toBe(1);

    const popHit = await request(app).get('/api/v1/events/popular?limit=10');
    expect(popHit.status).toBe(200);
    expect(popHit.headers['x-cache']).toBe('HIT');

    // 4. Event update invalidates detail + list caches immediately
    const updateEvRes = await request(app)
      .patch(`/api/v1/events/${ev1Id}`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({ title: `Updated Symphony ${uniqueTag}` });
    expect(updateEvRes.status).toBe(200);

    const detailAfterUpdate = await request(app).get(`/api/v1/events/${ev1Id}`);
    expect(detailAfterUpdate.status).toBe(200);
    expect(detailAfterUpdate.headers['x-cache']).toBe('MISS');
    expect(detailAfterUpdate.body.data.title).toBe(`Updated Symphony ${uniqueTag}`);

    const listAfterUpdate = await request(app).get(`/api/v1/events?q=${uniqueTag}`);
    expect(listAfterUpdate.status).toBe(200);
    expect(listAfterUpdate.headers['x-cache']).toBe('MISS');

    // 5. Venue update invalidates embedded venue summary in cached events
    await request(app).get(`/api/v1/events/${ev1Slug}`); // warm cache
    const updateVenueRes = await request(app)
      .patch(`/api/v1/venues/${venueId}`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({ name: `Renamed Arena ${uniqueTag}` });
    expect(updateVenueRes.status).toBe(200);

    const detailAfterVenueEdit = await request(app).get(`/api/v1/events/${ev1Slug}`);
    expect(detailAfterVenueEdit.status).toBe(200);
    expect(detailAfterVenueEdit.headers['x-cache']).toBe('MISS');
    expect(detailAfterVenueEdit.body.data.venue.name).toBe(`Renamed Arena ${uniqueTag}`);

    // 6. Cancel event invalidates detail cache so cancelled events return 404 immediately
    await request(app).get(`/api/v1/events/${ev1Id}`); // warm cache
    const cancelRes = await request(app)
      .post(`/api/v1/events/${ev1Id}/cancel`)
      .set('Authorization', `Bearer ${orgToken}`);
    expect(cancelRes.status).toBe(200);

    const detailAfterCancel = await request(app).get(`/api/v1/events/${ev1Id}`);
    expect(detailAfterCancel.status).toBe(404);

    // 7. Cached event detail NEVER weakens PostgreSQL seat reservation locks
    await request(app).get(`/api/v1/events/${ev2Id}`);
    const ev2CachedHit = await request(app).get(`/api/v1/events/${ev2Id}`);
    expect(ev2CachedHit.headers['x-cache']).toBe('HIT');

    const seatsRes = await request(app).get(`/api/v1/events/${ev2Id}/seats`);
    expect(seatsRes.status).toBe(200);
    const firstSeatId = seatsRes.body.data.seats[0].id as string;

    const custToken = signAccessToken(
      { userId: cust.id, role: cust.role as unknown as import('@eventx/shared-types').UserRole },
      testEnv.JWT_ACCESS_SECRET,
      testEnv.JWT_ACCESS_TTL,
    );

    const hold1 = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${custToken}`)
      .set('Idempotency-Key', `cache-hold-1-${crypto.randomUUID()}`)
      .send({ eventId: ev2Id, seatIds: [firstSeatId] });
    expect(hold1.status).toBe(201);
    createdBookingIds.push(hold1.body.data.id as string);

    const hold2 = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${orgToken}`)
      .set('Idempotency-Key', `cache-hold-2-${crypto.randomUUID()}`)
      .send({ eventId: ev2Id, seatIds: [firstSeatId] });
    expect(hold2.status).toBe(409);

    // 8. Observability stats reflect hits, misses, and invalidations
    const statsRes = await request(app).get('/api/v1/health/cache');
    expect(statsRes.status).toBe(200);
    const stats = statsRes.body.data as CacheStatsDto;
    expect(stats.hits).toBeGreaterThanOrEqual(3);
    expect(stats.misses).toBeGreaterThanOrEqual(6);
    expect(stats.invalidations).toBeGreaterThanOrEqual(3);
    expect(stats.hitRate).toBeGreaterThan(0);
  });

  it('degrades gracefully (X-Cache: BYPASS) when Redis is unreachable', async () => {
    const offlineBackend: RedisCacheBackend = {
      status: 'end',
      get: async () => {
        throw new Error('Redis is down');
      },
      set: async () => {
        throw new Error('Redis is down');
      },
      del: async () => 0,
      incr: async () => 1,
    };

    const cacheService = new RedisCacheService(offlineBackend, silentLogger);
    const app = createApp({ env: testEnv, prisma, cacheService });

    const listRes = await request(app).get('/api/v1/events?limit=5');
    expect(listRes.status).toBe(200);
    expect(listRes.headers['x-cache']).toBe('BYPASS');

    const popRes = await request(app).get('/api/v1/events/popular?limit=3');
    expect(popRes.status).toBe(200);
    expect(popRes.headers['x-cache']).toBe('BYPASS');
  });
});
