import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BookingStatus, SeatStatus } from '@eventx/shared-types';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { AppEnv } from '../../config/env';
import {
  BookingStatus as PrismaBookingStatus,
  PaymentStatus as PrismaPaymentStatus,
  SeatStatus as PrismaSeatStatus,
  UserRole as PrismaUserRole,
  type PrismaClient,
} from '../../generated/prisma';
import { createPrismaClient } from '../../infrastructure/prisma';
import type { RedisRateLimitClient } from '../../middleware/rate-limit';
import type { PaymentProviderAdapter } from '../payments/payment-provider.interface';
import { PaymentRepository } from '../payments/payment.repository';
import { PaymentService } from '../payments/payment.service';
import { BookingExpiryWorker } from './booking-expiry.worker';
import { BookingRepository } from './booking.repository';
import type { RedisHoldTracker } from './booking.types';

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

describe('Booking and Reservation module integration (PostgreSQL)', () => {
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdVenueIds: string[] = [];
  const createdEventIds: string[] = [];
  const createdBookingIds: string[] = [];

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

  function futureIso(hoursAhead: number): string {
    return new Date(Date.now() + hoursAhead * 60 * 60 * 1000).toISOString();
  }

  async function createAccountWithRole(
    role: PrismaUserRole,
    appOverride?: ReturnType<typeof createApp>,
  ) {
    const app = appOverride ?? createApp({ env: testEnv, prisma });
    const email = `book-${role.toLowerCase()}-${crypto.randomUUID()}@eventx.test`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: 'Password123',
        fullName: `Booking ${role}`,
      });
    const userId = reg.body.data.user.id as string;
    createdUserIds.push(userId);

    if (role !== PrismaUserRole.CUSTOMER) {
      await prisma.user.update({ where: { id: userId }, data: { role } });
      const login = await request(app).post('/api/v1/auth/login').send({
        email,
        password: 'Password123',
      });
      return { userId, token: login.body.data.accessToken as string };
    }

    return { userId, token: reg.body.data.accessToken as string };
  }

  async function setupPublishedEventWithSeats() {
    const app = createApp({ env: testEnv, prisma });
    const org = await createAccountWithRole(PrismaUserRole.ORGANIZER, app);

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        name: `Booking Venue ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Bengaluru',
        address: '100 MG Road',
        totalCapacity: 20,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        seats: [
          { section: 'VIP', rowLabel: 'A', seatNumber: '1', seatCategory: 'VIP' },
          { section: 'VIP', rowLabel: 'A', seatNumber: '2', seatCategory: 'VIP' },
          { section: 'Main', rowLabel: 'B', seatNumber: '1', seatCategory: 'STANDARD' },
          { section: 'Main', rowLabel: 'B', seatNumber: '2', seatCategory: 'STANDARD' },
        ],
      });

    const evtRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        venueId,
        title: `Live Concert ${crypto.randomUUID().slice(0, 6)}`,
        description: 'End-to-end reservation test event with multi-tier seats.',
        category: 'Concert',
        startsAt: futureIso(48),
        endsAt: futureIso(51),
      });
    const eventId = evtRes.body.data.id as string;
    createdEventIds.push(eventId);

    await request(app)
      .put(`/api/v1/events/${eventId}/pricing`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        tiers: [
          { seatCategory: 'VIP', priceMinor: 15000, currency: 'USD' },
          { seatCategory: 'STANDARD', priceMinor: 5000, currency: 'USD' },
        ],
      });

    await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org.token}`);

    const seatsRes = await request(app).get(`/api/v1/events/${eventId}/seats`);
    const seats = seatsRes.body.data.seats as Array<{
      id: string;
      seatCategory: string;
      priceMinor: number;
    }>;

    return {
      app,
      organizer: org,
      eventId,
      vipSeats: seats.filter((s) => s.seatCategory === 'VIP'),
      standardSeats: seats.filter((s) => s.seatCategory === 'STANDARD'),
    };
  }

  beforeAll(() => {
    prisma = createPrismaClient(testEnv.DATABASE_URL);
  });

  afterAll(async () => {
    if (createdBookingIds.length > 0) {
      await prisma.payment.deleteMany({ where: { bookingId: { in: createdBookingIds } } });
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: createdBookingIds } } });
      await prisma.booking.deleteMany({ where: { id: { in: createdBookingIds } } });
    }
    if (createdEventIds.length > 0) {
      await prisma.booking.deleteMany({ where: { eventId: { in: createdEventIds } } });
      await prisma.event.deleteMany({ where: { id: { in: createdEventIds } } });
    }
    if (createdVenueIds.length > 0) {
      await prisma.venue.deleteMany({ where: { id: { in: createdVenueIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('creates an atomic multi-seat hold with server-computed pricing, lists history, and cancels cleanly', async () => {
    const { app, eventId, vipSeats, standardSeats } = await setupPublishedEventWithSeats();
    const customer1 = await createAccountWithRole(PrismaUserRole.CUSTOMER, app);
    const customer2 = await createAccountWithRole(PrismaUserRole.CUSTOMER, app);

    const vipSeatId = vipSeats[0]!.id;
    const stdSeatId = standardSeats[0]!.id;

    // Missing Idempotency-Key is rejected
    const noKeyRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer1.token}`)
      .send({ eventId, seatIds: [vipSeatId] });
    expect(noKeyRes.status).toBe(400);

    // Reserve 1 VIP (15000) + 1 STANDARD (5000) -> server total 20000
    const idemKey = `idem-${crypto.randomUUID()}`;
    const createRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer1.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ eventId, seatIds: [vipSeatId, stdSeatId] });

    expect(createRes.status).toBe(201);
    const bookingId = createRes.body.data.id as string;
    createdBookingIds.push(bookingId);

    expect(createRes.body.data.status).toBe(BookingStatus.PENDING_PAYMENT);
    expect(createRes.body.data.totalMinor).toBe(20000);
    expect(createRes.body.data.currency).toBe('USD');
    expect(createRes.body.data.items).toHaveLength(2);

    // Verify seats are HELD in PostgreSQL with heldByBookingId & holdExpiresAt
    const heldSeats = await prisma.eventSeat.findMany({
      where: { id: { in: [vipSeatId, stdSeatId] } },
    });
    expect(
      heldSeats.every(
        (s) =>
          s.status === PrismaSeatStatus.HELD &&
          s.heldByBookingId === bookingId &&
          s.holdExpiresAt !== null,
      ),
    ).toBe(true);

    // Other customer cannot view booking details or cancel it
    const forbiddenGet = await request(app)
      .get(`/api/v1/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${customer2.token}`);
    expect(forbiddenGet.status).toBe(403);

    const forbiddenCancel = await request(app)
      .post(`/api/v1/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${customer2.token}`);
    expect(forbiddenCancel.status).toBe(403);

    // Owner sees it in history and details
    const listRes = await request(app)
      .get('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer1.token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.map((b: { id: string }) => b.id)).toContain(bookingId);

    // Cancel releases seats back to AVAILABLE
    const cancelRes = await request(app)
      .post(`/api/v1/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${customer1.token}`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe(BookingStatus.CANCELLED);
    expect(cancelRes.body.data.cancelledAt).toBeTruthy();

    const releasedSeats = await prisma.eventSeat.findMany({
      where: { id: { in: [vipSeatId, stdSeatId] } },
    });
    expect(
      releasedSeats.every(
        (s) =>
          s.status === PrismaSeatStatus.AVAILABLE &&
          s.heldByBookingId === null &&
          s.holdExpiresAt === null,
      ),
    ).toBe(true);

    // Customer 2 can now reserve the freed seat
    const rebookRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer2.token}`)
      .set('Idempotency-Key', `idem-${crypto.randomUUID()}`)
      .send({ eventId, seatIds: [vipSeatId] });
    expect(rebookRes.status).toBe(201);
    createdBookingIds.push(rebookRes.body.data.id as string);
  });

  it('enforces Idempotency-Key replay and rejects mismatched payloads with 409', async () => {
    const { app, eventId, vipSeats, standardSeats } = await setupPublishedEventWithSeats();
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER, app);
    const idemKey = `idem-replay-${crypto.randomUUID()}`;

    const firstRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ eventId, seatIds: [vipSeats[0]!.id, standardSeats[0]!.id] });

    expect(firstRes.status).toBe(201);
    createdBookingIds.push(firstRes.body.data.id as string);

    // Exact replay (even with reversed seat order) returns exact stored booking
    const replayRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ eventId, seatIds: [standardSeats[0]!.id, vipSeats[0]!.id] });

    expect(replayRes.status).toBe(201);
    expect(replayRes.headers['x-idempotent-replay']).toBe('true');
    expect(replayRes.body.data.id).toBe(firstRes.body.data.id);

    // Same key with different seatIds throws 409 Conflict
    const mismatchRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ eventId, seatIds: [vipSeats[1]!.id] });
    expect(mismatchRes.status).toBe(409);
  });

  it('rolls back entire multi-seat hold when one seat is blocked or held, and degrades gracefully if Redis fails', async () => {
    const failingRedis: RedisRateLimitClient & RedisHoldTracker = {
      status: 'ready',
      eval: async () => {
        throw new Error('Redis offline');
      },
      decr: async () => 0,
      del: async () => {
        throw new Error('Redis offline');
      },
      set: async () => {
        throw new Error('Redis offline');
      },
    };

    const { app: setupApp, organizer, eventId, vipSeats } = await setupPublishedEventWithSeats();
    const appWithFailingRedis = createApp({ env: testEnv, prisma, redis: failingRedis });
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER, setupApp);

    // Block vipSeats[1]
    await request(setupApp)
      .patch(`/api/v1/events/${eventId}/seats/status`)
      .set('Authorization', `Bearer ${organizer.token}`)
      .send({ seatIds: [vipSeats[1]!.id], status: SeatStatus.BLOCKED });

    // Attempting atomic hold of [vipSeats[0], vipSeats[1]] must fail AND keep vipSeats[0] AVAILABLE
    const partialFail = await request(appWithFailingRedis)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `idem-atomic-${crypto.randomUUID()}`)
      .send({ eventId, seatIds: [vipSeats[0]!.id, vipSeats[1]!.id] });
    expect(partialFail.status).toBe(409);

    const seat0AfterFail = await prisma.eventSeat.findUniqueOrThrow({
      where: { id: vipSeats[0]!.id },
    });
    expect(seat0AfterFail.status).toBe(PrismaSeatStatus.AVAILABLE);
    expect(seat0AfterFail.heldByBookingId).toBeNull();

    // Booking available seat vipSeats[0] succeeds even though Redis set() throws
    const resilientCreate = await request(appWithFailingRedis)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `idem-redis-down-${crypto.randomUUID()}`)
      .send({ eventId, seatIds: [vipSeats[0]!.id] });

    expect(resilientCreate.status).toBe(201);
    createdBookingIds.push(resilientCreate.body.data.id as string);
  });

  it('prevents double booking when 10 concurrent users race for the same seat', async () => {
    const { app, eventId, vipSeats } = await setupPublishedEventWithSeats();
    const targetSeatId = vipSeats[0]!.id;

    const customers = await Promise.all(
      Array.from({ length: 10 }, () => createAccountWithRole(PrismaUserRole.CUSTOMER, app)),
    );

    const responses = await Promise.all(
      customers.map((customer) =>
        request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${customer.token}`)
          .set('Idempotency-Key', `race-${crypto.randomUUID()}`)
          .send({ eventId, seatIds: [targetSeatId] }),
      ),
    );

    const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(9);

    const winner = responses.find((r) => r.status === 201)!;
    createdBookingIds.push(winner.body.data.id as string);

    const activeBookingItems = await prisma.bookingItem.count({
      where: { eventSeatId: targetSeatId },
    });
    expect(activeBookingItems).toBe(1);
  });

  it('handles overlapping multi-seat reservations in opposite orders without deadlocks', async () => {
    const { app, eventId, vipSeats, standardSeats } = await setupPublishedEventWithSeats();
    const vip1 = vipSeats[0]!.id;
    const std1 = standardSeats[0]!.id;
    const std2 = standardSeats[1]!.id;

    const [c1, c2, c3] = await Promise.all([
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
    ]);

    const [r1, r2, r3] = await Promise.all([
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${c1.token}`)
        .set('Idempotency-Key', `overlap-1-${crypto.randomUUID()}`)
        .send({ eventId, seatIds: [vip1, std1] }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${c2.token}`)
        .set('Idempotency-Key', `overlap-2-${crypto.randomUUID()}`)
        .send({ eventId, seatIds: [std1, vip1] }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${c3.token}`)
        .set('Idempotency-Key', `overlap-3-${crypto.randomUUID()}`)
        .send({ eventId, seatIds: [std1, std2] }),
    ]);

    const all = [r1, r2, r3];
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    expect(all.filter((r) => r.status === 409)).toHaveLength(2);

    const winnerId = all.find((r) => r.status === 201)!.body.data.id as string;
    createdBookingIds.push(winnerId);
  });

  it('serializes parallel retries with the exact same Idempotency-Key cleanly', async () => {
    const { app, eventId, vipSeats } = await setupPublishedEventWithSeats();
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER, app);
    const sharedKey = `parallel-idem-${crypto.randomUUID()}`;

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${customer.token}`)
          .set('Idempotency-Key', sharedKey)
          .send({ eventId, seatIds: [vipSeats[0]!.id] }),
      ),
    );

    expect(responses.every((r) => r.status === 201)).toBe(true);
    const uniqueBookingIds = new Set(responses.map((r) => r.body.data.id as string));
    expect(uniqueBookingIds.size).toBe(1);

    const bookingId = Array.from(uniqueBookingIds)[0]!;
    createdBookingIds.push(bookingId);

    const itemCount = await prisma.bookingItem.count({ where: { bookingId } });
    expect(itemCount).toBe(1);
  });

  it('expires abandoned holds cleanly while leaving CONFIRMED/BOOKED and active holds untouched', async () => {
    const deletedRedisKeys: string[] = [];
    const trackingRedis: RedisHoldTracker = {
      status: 'ready',
      del: async (...keys: string[]) => {
        deletedRedisKeys.push(...keys);
        return keys.length;
      },
    };

    const { app, eventId, vipSeats, standardSeats } = await setupPublishedEventWithSeats();
    const [custExpired, custConfirmed, custActive] = await Promise.all([
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
    ]);

    const seatExpired = vipSeats[0]!.id;
    const seatConfirmed = vipSeats[1]!.id;
    const seatActive = standardSeats[0]!.id;

    const [bExpRes, bConfRes, bActRes] = await Promise.all([
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${custExpired.token}`)
        .set('Idempotency-Key', `exp-1-${crypto.randomUUID()}`)
        .send({ eventId, seatIds: [seatExpired] }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${custConfirmed.token}`)
        .set('Idempotency-Key', `exp-2-${crypto.randomUUID()}`)
        .send({ eventId, seatIds: [seatConfirmed] }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${custActive.token}`)
        .set('Idempotency-Key', `exp-3-${crypto.randomUUID()}`)
        .send({ eventId, seatIds: [seatActive] }),
    ]);

    const expiredBookingId = bExpRes.body.data.id as string;
    const confirmedBookingId = bConfRes.body.data.id as string;
    const activeBookingId = bActRes.body.data.id as string;
    createdBookingIds.push(expiredBookingId, confirmedBookingId, activeBookingId);

    const pastDate = new Date(Date.now() - 5 * 60 * 1000);

    // 1. Simulate expired PENDING_PAYMENT booking
    await prisma.booking.update({
      where: { id: expiredBookingId },
      data: { expiresAt: pastDate },
    });

    // 2. Simulate booking confirmed just before stale expiry timestamp triggers
    await prisma.booking.update({
      where: { id: confirmedBookingId },
      data: {
        status: PrismaBookingStatus.CONFIRMED,
        confirmedAt: new Date(),
        expiresAt: pastDate,
      },
    });
    await prisma.eventSeat.update({
      where: { id: seatConfirmed },
      data: { status: PrismaSeatStatus.BOOKED },
    });

    const repo = new BookingRepository(prisma);
    const worker = new BookingExpiryWorker(
      repo,
      { sweepIntervalMs: 1000, batchSize: 10 },
      trackingRedis,
    );

    const sweptCount = await worker.runOnce();
    expect(sweptCount).toBe(1);
    expect(deletedRedisKeys).toEqual([`hold:booking:${expiredBookingId}`]);

    const [bExpAfter, bConfAfter, bActAfter] = await Promise.all([
      prisma.booking.findUniqueOrThrow({ where: { id: expiredBookingId } }),
      prisma.booking.findUniqueOrThrow({ where: { id: confirmedBookingId } }),
      prisma.booking.findUniqueOrThrow({ where: { id: activeBookingId } }),
    ]);
    expect(bExpAfter.status).toBe(PrismaBookingStatus.EXPIRED);
    expect(bConfAfter.status).toBe(PrismaBookingStatus.CONFIRMED);
    expect(bActAfter.status).toBe(PrismaBookingStatus.PENDING_PAYMENT);

    const [sExpAfter, sConfAfter, sActAfter] = await Promise.all([
      prisma.eventSeat.findUniqueOrThrow({ where: { id: seatExpired } }),
      prisma.eventSeat.findUniqueOrThrow({ where: { id: seatConfirmed } }),
      prisma.eventSeat.findUniqueOrThrow({ where: { id: seatActive } }),
    ]);
    expect(sExpAfter.status).toBe(PrismaSeatStatus.AVAILABLE);
    expect(sExpAfter.heldByBookingId).toBeNull();
    expect(sExpAfter.holdExpiresAt).toBeNull();

    expect(sConfAfter.status).toBe(PrismaSeatStatus.BOOKED);
    expect(sActAfter.status).toBe(PrismaSeatStatus.HELD);
    expect(sActAfter.heldByBookingId).toBe(activeBookingId);
  });

  it('returns the customer-friendly unavailable message when reserving a HELD seat', async () => {
    const { app, eventId, vipSeats } = await setupPublishedEventWithSeats();
    const [cust1, cust2] = await Promise.all([
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
    ]);

    const holdRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust1.token}`)
      .set('Idempotency-Key', `hold-msg-1-${crypto.randomUUID()}`)
      .send({ eventId, seatIds: [vipSeats[0]!.id] });
    expect(holdRes.status).toBe(201);
    createdBookingIds.push(holdRes.body.data.id as string);

    const conflictRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust2.token}`)
      .set('Idempotency-Key', `hold-msg-2-${crypto.randomUUID()}`)
      .send({ eventId, seatIds: [vipSeats[0]!.id] });

    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.message).toBe(
      'This ticket is temporarily unavailable. Please try again shortly.',
    );
  });

  it('verifies pending payments before releasing expired holds in BookingExpiryWorker', async () => {
    const deletedRedisKeys: string[] = [];
    const trackingRedis: RedisHoldTracker = {
      status: 'ready',
      del: async (...keys: string[]) => {
        deletedRedisKeys.push(...keys);
        return keys.length;
      },
    };

    const { app, eventId, vipSeats, standardSeats } = await setupPublishedEventWithSeats();
    const [custSucceed, custPending, custFail] = await Promise.all([
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
    ]);

    const seatSucceed = vipSeats[0]!.id;
    const seatPending = vipSeats[1]!.id;
    const seatFail = standardSeats[0]!.id;

    const [bSuccRes, bPendRes, bFailRes] = await Promise.all([
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${custSucceed.token}`)
        .set('Idempotency-Key', `ver-1-${crypto.randomUUID()}`)
        .send({ eventId, seatIds: [seatSucceed] }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${custPending.token}`)
        .set('Idempotency-Key', `ver-2-${crypto.randomUUID()}`)
        .send({ eventId, seatIds: [seatPending] }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${custFail.token}`)
        .set('Idempotency-Key', `ver-3-${crypto.randomUUID()}`)
        .send({ eventId, seatIds: [seatFail] }),
    ]);

    const bSuccId = bSuccRes.body.data.id as string;
    const bPendId = bPendRes.body.data.id as string;
    const bFailId = bFailRes.body.data.id as string;
    createdBookingIds.push(bSuccId, bPendId, bFailId);

    const succOrderId = `ord_succ_${crypto.randomUUID()}`;
    const pendOrderId = `ord_pend_${crypto.randomUUID()}`;
    const failOrderId = `ord_fail_${crypto.randomUUID()}`;

    await prisma.payment.createMany({
      data: [
        {
          bookingId: bSuccId,
          userId: custSucceed.userId,
          provider: 'mock',
          providerOrderId: succOrderId,
          providerPaymentId: `pay_succ_${crypto.randomUUID()}`,
          status: PrismaPaymentStatus.PENDING,
          amountMinor: 15000,
          currency: 'USD',
          attemptNumber: 1,
        },
        {
          bookingId: bPendId,
          userId: custPending.userId,
          provider: 'mock',
          providerOrderId: pendOrderId,
          providerPaymentId: `pay_pend_${crypto.randomUUID()}`,
          status: PrismaPaymentStatus.PROCESSING,
          amountMinor: 15000,
          currency: 'USD',
          attemptNumber: 1,
        },
        {
          bookingId: bFailId,
          userId: custFail.userId,
          provider: 'mock',
          providerOrderId: failOrderId,
          providerPaymentId: `pay_fail_${crypto.randomUUID()}`,
          status: PrismaPaymentStatus.PENDING,
          amountMinor: 7500,
          currency: 'USD',
          attemptNumber: 1,
        },
      ],
    });

    const pastDate = new Date(Date.now() - 5 * 60 * 1000);
    await prisma.booking.updateMany({
      where: { id: { in: [bSuccId, bPendId, bFailId] } },
      data: { expiresAt: pastDate },
    });

    const stubProvider: PaymentProviderAdapter = {
      providerName: 'mock',
      createOrder: async () => {
        throw new Error('Not used');
      },
      verifyWebhookSignature: () => {},
      parseWebhookEvent: () => {
        throw new Error('Not used');
      },
      verifyPaymentWithProvider: async (providerOrderId, providerPaymentId) => {
        if (providerOrderId === succOrderId) {
          return {
            providerOrderId,
            providerPaymentId: providerPaymentId ?? 'pay_succ',
            status: 'SUCCEEDED',
            amountMinor: 15000,
            currency: 'USD',
          };
        }
        if (providerOrderId === pendOrderId) {
          return {
            providerOrderId,
            providerPaymentId: providerPaymentId ?? 'pay_pend',
            status: 'PENDING',
            amountMinor: 15000,
            currency: 'USD',
          };
        }
        return {
          providerOrderId,
          providerPaymentId: providerPaymentId ?? 'pay_fail',
          status: 'FAILED',
          amountMinor: 7500,
          currency: 'USD',
          failureReason: 'Card declined',
        };
      },
      refundPayment: async () => ({
        providerRefundId: `re_${crypto.randomUUID()}`,
        refundedMinor: 15000,
      }),
    };

    const repo = new BookingRepository(prisma);
    const paymentService = new PaymentService(
      new PaymentRepository(prisma),
      stubProvider,
      undefined,
      trackingRedis,
    );
    const worker = new BookingExpiryWorker(
      repo,
      { sweepIntervalMs: 1000, batchSize: 10 },
      trackingRedis,
      undefined,
      paymentService,
    );

    const sweptCount = await worker.runOnce();
    expect(sweptCount).toBe(1);

    const [bSuccAfter, bPendAfter, bFailAfter] = await Promise.all([
      prisma.booking.findUniqueOrThrow({ where: { id: bSuccId } }),
      prisma.booking.findUniqueOrThrow({ where: { id: bPendId } }),
      prisma.booking.findUniqueOrThrow({ where: { id: bFailId } }),
    ]);
    expect(bSuccAfter.status).toBe(PrismaBookingStatus.CONFIRMED);
    expect(bPendAfter.status).toBe(PrismaBookingStatus.PENDING_PAYMENT);
    expect(bFailAfter.status).toBe(PrismaBookingStatus.EXPIRED);

    const [sSuccAfter, sPendAfter, sFailAfter] = await Promise.all([
      prisma.eventSeat.findUniqueOrThrow({ where: { id: seatSucceed } }),
      prisma.eventSeat.findUniqueOrThrow({ where: { id: seatPending } }),
      prisma.eventSeat.findUniqueOrThrow({ where: { id: seatFail } }),
    ]);
    expect(sSuccAfter.status).toBe(PrismaSeatStatus.BOOKED);
    expect(sPendAfter.status).toBe(PrismaSeatStatus.HELD);
    expect(sFailAfter.status).toBe(PrismaSeatStatus.AVAILABLE);
    expect(sFailAfter.heldByBookingId).toBeNull();
    expect(sFailAfter.holdExpiresAt).toBeNull();

    const [pSuccAfter, pPendAfter, pFailAfter] = await Promise.all([
      prisma.payment.findFirstOrThrow({ where: { bookingId: bSuccId } }),
      prisma.payment.findFirstOrThrow({ where: { bookingId: bPendId } }),
      prisma.payment.findFirstOrThrow({ where: { bookingId: bFailId } }),
    ]);
    expect(pSuccAfter.status).toBe(PrismaPaymentStatus.SUCCEEDED);
    expect(pPendAfter.status).toBe(PrismaPaymentStatus.PROCESSING);
    expect(pFailAfter.status).toBe(PrismaPaymentStatus.FAILED);
  });
});
