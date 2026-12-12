import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SeatStatus } from '@eventx/shared-types';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { AppEnv } from '../../config/env';
import {
  Prisma,
  SeatStatus as PrismaSeatStatus,
  UserRole as PrismaUserRole,
  type PrismaClient,
} from '../../generated/prisma';
import { createPrismaClient } from '../../infrastructure/prisma';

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

describe('Seat Inventory Management integration (PostgreSQL)', () => {
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdVenueIds: string[] = [];
  const createdEventIds: string[] = [];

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

  async function createAccountWithRole(role: PrismaUserRole) {
    const app = createApp({ env: testEnv, prisma });
    const email = `inv-${role.toLowerCase()}-${crypto.randomUUID()}@eventx.test`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: 'Password123',
        fullName: `Inventory ${role}`,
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

  function futureIso(hoursAhead: number): string {
    return new Date(Date.now() + hoursAhead * 60 * 60 * 1000).toISOString();
  }

  beforeAll(() => {
    prisma = createPrismaClient(testEnv.DATABASE_URL);
  });

  afterAll(async () => {
    if (createdEventIds.length > 0) {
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

  it('configures category pricing, initializes event_seats on publish, and serves availability', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER);

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        name: 'Inventory Theater',
        city: 'Chennai',
        address: '10 Anna Salai',
        totalCapacity: 10,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        seats: [
          { section: 'Front', rowLabel: 'A', seatNumber: '1', seatCategory: 'VIP' },
          { section: 'Front', rowLabel: 'A', seatNumber: '2', seatCategory: 'VIP' },
          { section: 'Rear', rowLabel: 'B', seatNumber: '1', seatCategory: 'STANDARD' },
        ],
      });

    const evtRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        venueId,
        title: 'Symphony Night',
        description: 'Classical orchestra performance with VIP and standard seating.',
        category: 'Concert',
        startsAt: futureIso(48),
        endsAt: futureIso(51),
      });
    const eventId = evtRes.body.data.id as string;
    createdEventIds.push(eventId);

    // Customer cannot configure pricing
    const forbiddenPricing = await request(app)
      .put(`/api/v1/events/${eventId}/pricing`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ tiers: [{ seatCategory: 'VIP', priceMinor: 10000, currency: 'USD' }] });
    expect(forbiddenPricing.status).toBe(403);

    // Partial pricing (only VIP) fails publish with descriptive missing category error
    const partialPricing = await request(app)
      .put(`/api/v1/events/${eventId}/pricing`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ tiers: [{ seatCategory: 'VIP', priceMinor: 15000, currency: 'USD' }] });
    expect(partialPricing.status).toBe(200);

    const failPublish = await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org.token}`);
    expect(failPublish.status).toBe(400);
    expect(failPublish.body.error.message).toMatch(/STANDARD/);

    // Configure full pricing for both VIP and STANDARD
    const fullPricing = await request(app)
      .put(`/api/v1/events/${eventId}/pricing`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        tiers: [
          { seatCategory: 'VIP', priceMinor: 15000, currency: 'USD' },
          { seatCategory: 'STANDARD', priceMinor: 7500, currency: 'USD' },
        ],
      });
    expect(fullPricing.status).toBe(200);
    expect(fullPricing.body.data).toHaveLength(2);

    // Public cannot view seats while DRAFT
    const draftPublicSeats = await request(app).get(`/api/v1/events/${eventId}/seats`);
    expect(draftPublicSeats.status).toBe(404);

    // Publish event atomically initializes 3 event_seats
    const pubRes = await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org.token}`);
    expect(pubRes.status).toBe(200);

    // Cannot edit pricing after publishing
    const editPublishedPricing = await request(app)
      .put(`/api/v1/events/${eventId}/pricing`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ tiers: [{ seatCategory: 'VIP', priceMinor: 20000, currency: 'USD' }] });
    expect(editPublishedPricing.status).toBe(400);

    // Public availability returns ordered seats + backend prices + summary
    const availRes = await request(app).get(`/api/v1/events/${eventId}/seats`);
    expect(availRes.status).toBe(200);
    expect(availRes.body.data.summary).toEqual({
      total: 3,
      available: 3,
      held: 0,
      booked: 0,
      blocked: 0,
    });
    expect(availRes.body.data.seats).toHaveLength(3);

    const vipSeat = availRes.body.data.seats.find(
      (s: { seatCategory: string }) => s.seatCategory === 'VIP',
    );
    const stdSeat = availRes.body.data.seats.find(
      (s: { seatCategory: string }) => s.seatCategory === 'STANDARD',
    );
    expect(vipSeat.priceMinor).toBe(15000);
    expect(stdSeat.priceMinor).toBe(7500);

    // Section filter returns only Front seats while summary stays event-wide
    const frontRes = await request(app).get(`/api/v1/events/${eventId}/seats?section=Front`);
    expect(frontRes.status).toBe(200);
    expect(frontRes.body.data.seats).toHaveLength(2);
    expect(frontRes.body.data.summary.total).toBe(3);
  });

  it('toggles seat status AVAILABLE <-> BLOCKED with authorization and immutability guards', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org1 = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const org2 = await createAccountWithRole(PrismaUserRole.ORGANIZER);

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org1.token}`)
      .send({
        name: 'Blockable Hall',
        city: 'Delhi',
        address: '5 Connaught Place',
        totalCapacity: 5,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({
        seats: [
          { section: 'A', rowLabel: '1', seatNumber: '1', seatCategory: 'GENERAL' },
          { section: 'A', rowLabel: '1', seatNumber: '2', seatCategory: 'GENERAL' },
        ],
      });

    const evtRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org1.token}`)
      .send({
        venueId,
        title: 'Seat State Show',
        description: 'Testing organizer seat blocking and unblocking controls.',
        category: 'Theater',
        startsAt: futureIso(24),
        endsAt: futureIso(26),
      });
    const eventId = evtRes.body.data.id as string;
    createdEventIds.push(eventId);

    await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({ defaultPriceMinor: 4000, currency: 'USD' });

    const seatsRes = await request(app).get(`/api/v1/events/${eventId}/seats`);
    const seat1Id = seatsRes.body.data.seats[0].id as string;

    // Other organizer cannot block seats
    const forbiddenBlock = await request(app)
      .patch(`/api/v1/events/${eventId}/seats/status`)
      .set('Authorization', `Bearer ${org2.token}`)
      .send({ seatIds: [seat1Id], status: SeatStatus.BLOCKED });
    expect(forbiddenBlock.status).toBe(403);

    // Owner blocks seat 1
    const blockRes = await request(app)
      .patch(`/api/v1/events/${eventId}/seats/status`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({ seatIds: [seat1Id], status: SeatStatus.BLOCKED });
    expect(blockRes.status).toBe(200);
    expect(blockRes.body.data[0].status).toBe('BLOCKED');

    // Summary reflects 1 available, 1 blocked
    const afterBlock = await request(app).get(`/api/v1/events/${eventId}/seats`);
    expect(afterBlock.body.data.summary).toEqual({
      total: 2,
      available: 1,
      held: 0,
      booked: 0,
      blocked: 1,
    });

    // Unblock back to AVAILABLE
    const unblockRes = await request(app)
      .patch(`/api/v1/events/${eventId}/seats/status`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({ seatIds: [seat1Id], status: SeatStatus.AVAILABLE });
    expect(unblockRes.status).toBe(200);
    expect(unblockRes.body.data[0].status).toBe('AVAILABLE');

    // HELD and BOOKED seats cannot be modified via manual block/unblock controls
    const seat2Id = seatsRes.body.data.seats[1].id as string;
    await prisma.eventSeat.update({
      where: { id: seat1Id },
      data: { status: PrismaSeatStatus.HELD },
    });
    await prisma.eventSeat.update({
      where: { id: seat2Id },
      data: { status: PrismaSeatStatus.BOOKED },
    });

    const heldBlockRes = await request(app)
      .patch(`/api/v1/events/${eventId}/seats/status`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({ seatIds: [seat1Id], status: SeatStatus.BLOCKED });
    expect(heldBlockRes.status).toBe(409);
    expect(heldBlockRes.body.error.message).toMatch(/HELD or BOOKED/);

    const bookedBlockRes = await request(app)
      .patch(`/api/v1/events/${eventId}/seats/status`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({ seatIds: [seat2Id], status: SeatStatus.BLOCKED });
    expect(bookedBlockRes.status).toBe(409);

    const heldUnblockRes = await request(app)
      .patch(`/api/v1/events/${eventId}/seats/status`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({ seatIds: [seat1Id], status: SeatStatus.AVAILABLE });
    expect(heldUnblockRes.status).toBe(409);
  });

  it('keeps multi-event inventory isolated on the same venue and enforces UNIQUE(event_id, venue_seat_id)', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org = await createAccountWithRole(PrismaUserRole.ORGANIZER);

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        name: 'Shared Arena',
        city: 'Mumbai',
        address: '42 Marine Drive',
        totalCapacity: 10,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        seats: [
          { section: 'Main', rowLabel: 'A', seatNumber: '1', seatCategory: 'GENERAL' },
          { section: 'Main', rowLabel: 'A', seatNumber: '2', seatCategory: 'GENERAL' },
        ],
      });

    const eventARes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        venueId,
        title: 'Morning Show',
        description: 'First event sharing the same physical venue seats.',
        category: 'Comedy',
        startsAt: futureIso(24),
        endsAt: futureIso(26),
      });
    const eventAId = eventARes.body.data.id as string;
    createdEventIds.push(eventAId);

    const eventBRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        venueId,
        title: 'Evening Show',
        description: 'Second event sharing the same physical venue seats.',
        category: 'Concert',
        startsAt: futureIso(30),
        endsAt: futureIso(32),
      });
    const eventBId = eventBRes.body.data.id as string;
    createdEventIds.push(eventBId);

    const pubA = await request(app)
      .post(`/api/v1/events/${eventAId}/publish`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ defaultPriceMinor: 12000, currency: 'USD' });
    expect(pubA.status).toBe(200);

    const pubB = await request(app)
      .post(`/api/v1/events/${eventBId}/publish`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ defaultPriceMinor: 4500, currency: 'USD' });
    expect(pubB.status).toBe(200);

    const seatsARes = await request(app).get(`/api/v1/events/${eventAId}/seats`);
    const seatsBRes = await request(app).get(`/api/v1/events/${eventBId}/seats`);
    expect(seatsARes.status).toBe(200);
    expect(seatsBRes.status).toBe(200);

    const seatsA = seatsARes.body.data.seats as Array<{
      id: string;
      venueSeatId: string;
      priceMinor: number;
    }>;
    const seatsB = seatsBRes.body.data.seats as Array<{
      id: string;
      venueSeatId: string;
      priceMinor: number;
    }>;

    expect(seatsA).toHaveLength(2);
    expect(seatsB).toHaveLength(2);
    expect(seatsA.every((s) => s.priceMinor === 12000)).toBe(true);
    expect(seatsB.every((s) => s.priceMinor === 4500)).toBe(true);
    expect(seatsA.map((s) => s.venueSeatId).sort()).toEqual(
      seatsB.map((s) => s.venueSeatId).sort(),
    );

    // Blocking a seat in Event A does not affect Event B
    const blockARes = await request(app)
      .patch(`/api/v1/events/${eventAId}/seats/status`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ seatIds: [seatsA[0]!.id], status: SeatStatus.BLOCKED });
    expect(blockARes.status).toBe(200);

    const afterA = await request(app).get(`/api/v1/events/${eventAId}/seats`);
    const afterB = await request(app).get(`/api/v1/events/${eventBId}/seats`);
    expect(afterA.body.data.summary).toEqual({
      total: 2,
      available: 1,
      held: 0,
      booked: 0,
      blocked: 1,
    });
    expect(afterB.body.data.summary).toEqual({
      total: 2,
      available: 2,
      held: 0,
      booked: 0,
      blocked: 0,
    });

    // Database UNIQUE(event_id, venue_seat_id) constraint rejects duplicate inventory row
    let caughtError: unknown;
    try {
      await prisma.eventSeat.create({
        data: {
          eventId: eventAId,
          venueSeatId: seatsA[0]!.venueSeatId,
          status: PrismaSeatStatus.AVAILABLE,
          priceMinor: 12000,
          currency: 'USD',
        },
      });
    } catch (err) {
      caughtError = err;
    }
    expect(caughtError).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((caughtError as Prisma.PrismaClientKnownRequestError).code).toBe('P2002');
  });

  it('prevents duplicate event_seats under concurrent double-publish requests', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org = await createAccountWithRole(PrismaUserRole.ORGANIZER);

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        name: 'Concurrent Hall',
        city: 'Pune',
        address: '88 FC Road',
        totalCapacity: 10,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        seats: [
          { section: 'Floor', rowLabel: '1', seatNumber: '1', seatCategory: 'GENERAL' },
          { section: 'Floor', rowLabel: '1', seatNumber: '2', seatCategory: 'GENERAL' },
          { section: 'Floor', rowLabel: '1', seatNumber: '3', seatCategory: 'GENERAL' },
        ],
      });

    const evtRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        venueId,
        title: 'Race-Safe Premiere',
        description:
          'Verifies row locking prevents double seat initialization on concurrent publish.',
        category: 'Concert',
        startsAt: futureIso(36),
        endsAt: futureIso(38),
      });
    const eventId = evtRes.body.data.id as string;
    createdEventIds.push(eventId);

    const [res1, res2] = await Promise.all([
      request(app)
        .post(`/api/v1/events/${eventId}/publish`)
        .set('Authorization', `Bearer ${org.token}`)
        .send({ defaultPriceMinor: 6000, currency: 'USD' }),
      request(app)
        .post(`/api/v1/events/${eventId}/publish`)
        .set('Authorization', `Bearer ${org.token}`)
        .send({ defaultPriceMinor: 6000, currency: 'USD' }),
    ]);

    expect([res1.status, res2.status].sort((a, b) => a - b)).toEqual([200, 400]);

    const seatCount = await prisma.eventSeat.count({ where: { eventId } });
    expect(seatCount).toBe(3);
  });

  it('masks HELD seat status and holdExpiresAt from customer/public views while keeping HELD visible to the organizer', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER);

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        name: 'Masking Arena',
        city: 'Bengaluru',
        address: '10 MG Road',
        totalCapacity: 10,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        seats: [
          { section: 'Main', rowLabel: 'A', seatNumber: '1', seatCategory: 'GENERAL' },
          { section: 'Main', rowLabel: 'A', seatNumber: '2', seatCategory: 'GENERAL' },
        ],
      });

    const evtRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        venueId,
        title: 'Masked Hold Show',
        description: 'Ensures HELD status is masked from customers and public.',
        category: 'Concert',
        startsAt: futureIso(24),
        endsAt: futureIso(26),
      });
    const eventId = evtRes.body.data.id as string;
    createdEventIds.push(eventId);

    await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ defaultPriceMinor: 5000, currency: 'USD' });

    const initialSeats = await request(app).get(`/api/v1/events/${eventId}/seats`);
    const seat1Id = initialSeats.body.data.seats[0].id as string;

    const holdRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `mask-hold-${crypto.randomUUID()}`)
      .send({ eventId, seatIds: [seat1Id] });
    expect(holdRes.status).toBe(201);
    const bookingId = holdRes.body.data.id as string;

    // Public and customer views mask HELD -> BLOCKED and omit holdExpiresAt
    const [publicView, customerView, orgView] = await Promise.all([
      request(app).get(`/api/v1/events/${eventId}/seats`),
      request(app)
        .get(`/api/v1/events/${eventId}/seats`)
        .set('Authorization', `Bearer ${customer.token}`),
      request(app)
        .get(`/api/v1/events/${eventId}/seats`)
        .set('Authorization', `Bearer ${org.token}`),
    ]);

    for (const view of [publicView, customerView]) {
      expect(view.status).toBe(200);
      expect(view.body.data.summary).toEqual({
        total: 2,
        available: 1,
        held: 0,
        booked: 0,
        blocked: 1,
      });
      const maskedSeat = view.body.data.seats.find((s: { id: string }) => s.id === seat1Id);
      expect(maskedSeat.status).toBe(SeatStatus.BLOCKED);
      expect(maskedSeat.holdExpiresAt).toBeNull();
    }

    // Organizer still sees the internal HELD state
    expect(orgView.status).toBe(200);
    expect(orgView.body.data.summary).toEqual({
      total: 2,
      available: 1,
      held: 1,
      booked: 0,
      blocked: 0,
    });
    const orgHeldSeat = orgView.body.data.seats.find((s: { id: string }) => s.id === seat1Id);
    expect(orgHeldSeat.status).toBe(SeatStatus.HELD);
    expect(orgHeldSeat.holdExpiresAt).not.toBeNull();

    // Clean up booking so event deletion in afterAll succeeds cleanly
    await prisma.eventSeat.updateMany({
      where: { heldByBookingId: bookingId },
      data: { heldByBookingId: null, holdExpiresAt: null, status: PrismaSeatStatus.AVAILABLE },
    });
    await prisma.bookingItem.deleteMany({ where: { bookingId } });
    await prisma.booking.delete({ where: { id: bookingId } });
  });
});
