import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { AppEnv } from '../../config/env';
import { type PrismaClient, UserRole as PrismaUserRole } from '../../generated/prisma';
import { createPrismaClient } from '../../infrastructure/prisma';
import type { OutboxPublisher } from '../../infrastructure/rabbitmq';
import { hashPassword } from '../../shared/crypto';
import { signAccessToken } from '../../shared/jwt';
import { BookingExpiryWorker } from '../bookings/booking-expiry.worker';
import { BookingRepository } from '../bookings/booking.repository';
import { OutboxRelayWorker } from '../notifications/outbox-relay.worker';
import { OutboxRepository } from '../notifications/outbox.repository';

function resolveTestConfig(instanceId: string): AppEnv {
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
    INSTANCE_ID: instanceId,
    TRUST_PROXY: 1,
    DB_CONNECTION_LIMIT: 15,
    DB_POOL_TIMEOUT_SECONDS: 10,
    EXTERNAL_CALL_TIMEOUT_MS: 5_000,
    CIRCUIT_BREAKER_FAILURE_THRESHOLD: 5,
    CIRCUIT_BREAKER_RESET_MS: 30_000,
  };
}

describe('Multi-Instance Scaling & SKIP LOCKED Worker Coordination (PostgreSQL)', () => {
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdVenueIds: string[] = [];
  const createdEventIds: string[] = [];
  const createdBookingIds: string[] = [];
  const createdOutboxIds: string[] = [];

  beforeAll(() => {
    prisma = createPrismaClient(resolveTestConfig('scale-coord').DATABASE_URL);
  });

  afterAll(async () => {
    if (createdOutboxIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { id: { in: createdOutboxIds } } });
    }
    if (createdBookingIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: createdBookingIds } } });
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

  it('returns 503 draining on GET /ready once app instance enters graceful shutdown', async () => {
    let isDraining = false;
    const app = createApp({
      env: resolveTestConfig('api-drain'),
      readinessProbes: {
        postgres: async () => 'up',
        redis: async () => 'up',
        rabbitmq: async () => 'up',
      },
      isDraining: () => isDraining,
    });

    const before = await request(app).get('/ready');
    expect(before.status).toBe(200);
    expect(before.body.data.status).toBe('ok');

    isDraining = true;
    const after = await request(app).get('/ready');
    expect(after.status).toBe(503);
    expect(after.body.data.status).toBe('draining');
  });

  it('prevents double booking across two concurrent API instances without distributed locks', async () => {
    const app1 = createApp({ env: resolveTestConfig('api-node-1'), prisma });
    const app2 = createApp({ env: resolveTestConfig('api-node-2'), prisma });

    const passwordHash = await hashPassword('Password123', 4);
    const org = await prisma.user.create({
      data: {
        email: `scale-org-${crypto.randomUUID()}@eventx.test`,
        passwordHash,
        fullName: 'Scale Org',
        role: PrismaUserRole.ORGANIZER,
      },
    });
    const user1 = await prisma.user.create({
      data: {
        email: `scale-u1-${crypto.randomUUID()}@eventx.test`,
        passwordHash,
        fullName: 'Scale User 1',
        role: PrismaUserRole.CUSTOMER,
      },
    });
    const user2 = await prisma.user.create({
      data: {
        email: `scale-u2-${crypto.randomUUID()}@eventx.test`,
        passwordHash,
        fullName: 'Scale User 2',
        role: PrismaUserRole.CUSTOMER,
      },
    });
    createdUserIds.push(org.id, user1.id, user2.id);

    const orgToken = signAccessToken(
      { userId: org.id, role: org.role as unknown as import('@eventx/shared-types').UserRole },
      resolveTestConfig('a').JWT_ACCESS_SECRET,
      '15m',
    );
    const tok1 = signAccessToken(
      { userId: user1.id, role: user1.role as unknown as import('@eventx/shared-types').UserRole },
      resolveTestConfig('a').JWT_ACCESS_SECRET,
      '15m',
    );
    const tok2 = signAccessToken(
      { userId: user2.id, role: user2.role as unknown as import('@eventx/shared-types').UserRole },
      resolveTestConfig('a').JWT_ACCESS_SECRET,
      '15m',
    );

    const venueRes = await request(app1)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        name: `Scale Hall ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Delhi',
        address: '10 Connaught Place',
        totalCapacity: 10,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    await request(app1)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        seats: [
          { section: 'VIP', rowLabel: 'A', seatNumber: '1', seatCategory: 'VIP' },
          { section: 'VIP', rowLabel: 'A', seatNumber: '2', seatCategory: 'VIP' },
        ],
      });

    const eventRes = await request(app1)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        venueId,
        title: 'Multi-Instance Lock Race',
        description: 'Testing concurrent seat locks across independent Express instances.',
        category: 'Concert',
        startsAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
        endsAt: new Date(Date.now() + 27 * 3600_000).toISOString(),
      });
    const eventId = eventRes.body.data.id as string;
    createdEventIds.push(eventId);

    await request(app1)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({ defaultPriceMinor: 8000, currency: 'USD' });

    const seatsRes = await request(app2).get(`/api/v1/events/${eventId}/seats`);
    const seatIds = (seatsRes.body.data.seats as Array<{ id: string }>).map((s) => s.id);

    const [res1, res2] = await Promise.all([
      request(app1)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${tok1}`)
        .set('Idempotency-Key', `scale-race-1-${crypto.randomUUID()}`)
        .send({ eventId, seatIds }),
      request(app2)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${tok2}`)
        .set('Idempotency-Key', `scale-race-2-${crypto.randomUUID()}`)
        .send({ eventId, seatIds }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([201, 409]);
    const winnerId = (res1.status === 201 ? res1.body.data.id : res2.body.data.id) as string;
    createdBookingIds.push(winnerId);

    const activeBookings = await prisma.booking.findMany({ where: { eventId } });
    expect(activeBookings).toHaveLength(1);
    expect(activeBookings[0]?.id).toBe(winnerId);
  });

  it('coordinates parallel BookingExpiryWorker and OutboxRelayWorker instances cleanly via SKIP LOCKED', async () => {
    const user = await prisma.user.create({
      data: {
        email: `worker-coord-${crypto.randomUUID()}@eventx.test`,
        passwordHash: 'hash',
        fullName: 'Worker Coord',
        role: PrismaUserRole.CUSTOMER,
      },
    });
    createdUserIds.push(user.id);

    const venue = await prisma.venue.create({
      data: {
        ownerId: user.id,
        name: `Worker Hall ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Pune',
        address: '1 FC Road',
        totalCapacity: 5,
      },
    });
    createdVenueIds.push(venue.id);

    const vSeat = await prisma.venueSeat.create({
      data: {
        venueId: venue.id,
        section: 'A',
        rowLabel: '1',
        seatNumber: '1',
        seatCategory: 'GENERAL',
      },
    });

    const evt = await prisma.event.create({
      data: {
        organizerId: user.id,
        venueId: venue.id,
        title: 'Worker Skip Locked Event',
        slug: `worker-skip-${crypto.randomUUID().slice(0, 8)}`,
        description: 'Testing parallel sweeper and outbox worker coordination.',
        category: 'Music',
        status: 'PUBLISHED',
        startsAt: new Date(Date.now() + 24 * 3600_000),
        endsAt: new Date(Date.now() + 26 * 3600_000),
      },
    });
    createdEventIds.push(evt.id);

    const eSeat = await prisma.eventSeat.create({
      data: {
        eventId: evt.id,
        venueSeatId: vSeat.id,
        status: 'HELD',
        priceMinor: 2000,
        currency: 'USD',
      },
    });

    const expiredBooking = await prisma.booking.create({
      data: {
        userId: user.id,
        eventId: evt.id,
        status: 'PENDING_PAYMENT',
        totalMinor: 2000,
        currency: 'USD',
        expiresAt: new Date(Date.now() - 60_000),
        items: {
          create: {
            eventSeatId: eSeat.id,
            unitPriceMinor: 2000,
            currency: 'USD',
          },
        },
      },
    });
    createdBookingIds.push(expiredBooking.id);
    await prisma.eventSeat.update({
      where: { id: eSeat.id },
      data: { heldByBookingId: expiredBooking.id, holdExpiresAt: expiredBooking.expiresAt },
    });

    // Two parallel expiry workers sweep concurrently -> strictly 1 booking.expired outbox row created
    const bookingRepo1 = new BookingRepository(prisma);
    const bookingRepo2 = new BookingRepository(prisma);
    const expiry1 = new BookingExpiryWorker(bookingRepo1, { sweepIntervalMs: 1000 });
    const expiry2 = new BookingExpiryWorker(bookingRepo2, { sweepIntervalMs: 1000 });

    await Promise.all([expiry1.runOnce(), expiry2.runOnce()]);

    const expiryOutboxRows = await prisma.outboxEvent.findMany({
      where: { aggregateId: expiredBooking.id, eventType: 'booking.expired' },
    });
    expect(expiryOutboxRows).toHaveLength(1);
    createdOutboxIds.push(expiryOutboxRows[0]!.id);

    // Seed 6 additional pending outbox rows and relay concurrently across 2 workers
    const batchAggregateId = crypto.randomUUID();
    const seededOutboxIds: string[] = [expiryOutboxRows[0]!.id];
    for (let i = 0; i < 6; i += 1) {
      const row = await prisma.outboxEvent.create({
        data: {
          aggregateType: 'BOOKING',
          aggregateId: batchAggregateId,
          eventType: 'booking.confirmed',
          routingKey: 'booking.confirmed',
          payload: { index: i, userId: user.id },
          status: 'PENDING',
        },
      });
      seededOutboxIds.push(row.id);
      createdOutboxIds.push(row.id);
    }

    const publishedIds: string[] = [];
    const countingPublisher: OutboxPublisher = {
      publishOutboxEvent: async (params) => {
        publishedIds.push(params.id);
      },
    };

    const relay1 = new OutboxRelayWorker(new OutboxRepository(prisma), countingPublisher, {
      pollIntervalMs: 1000,
      batchSize: 50,
    });
    const relay2 = new OutboxRelayWorker(new OutboxRepository(prisma), countingPublisher, {
      pollIntervalMs: 1000,
      batchSize: 50,
    });

    await Promise.all([relay1.runOnce(), relay2.runOnce()]);

    const ourPublished = publishedIds.filter((id) => seededOutboxIds.includes(id));
    expect(ourPublished).toHaveLength(seededOutboxIds.length);
    expect(new Set(ourPublished).size).toBe(seededOutboxIds.length);

    const persisted = await prisma.outboxEvent.findMany({
      where: { id: { in: seededOutboxIds } },
    });
    expect(persisted.every((row) => row.status === 'PUBLISHED')).toBe(true);
  });
});
