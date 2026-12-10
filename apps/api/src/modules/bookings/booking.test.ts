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
  SeatStatus as PrismaSeatStatus,
  UserRole as PrismaUserRole,
  type PrismaClient,
} from '../../generated/prisma';
import { createPrismaClient } from '../../infrastructure/prisma';
import type { RedisRateLimitClient } from '../../middleware/rate-limit';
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
});
