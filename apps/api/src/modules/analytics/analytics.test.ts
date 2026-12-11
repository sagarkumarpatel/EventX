import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
import { createRedisClient } from '../../infrastructure/redis';
import { createLogger } from '../../shared/logger';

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
    INSTANCE_ID: 'api-analytics-test',
    TRUST_PROXY: 1,
    DB_CONNECTION_LIMIT: 15,
    DB_POOL_TIMEOUT_SECONDS: 10,
    EXTERNAL_CALL_TIMEOUT_MS: 5_000,
    CIRCUIT_BREAKER_FAILURE_THRESHOLD: 5,
    CIRCUIT_BREAKER_RESET_MS: 30_000,
  };
}

describe('Analytics Module Integration (PostgreSQL + Redis)', () => {
  const testEnv = resolveTestConfig();
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdVenueIds: string[] = [];
  const createdEventIds: string[] = [];
  const createdBookingIds: string[] = [];
  const createdPaymentIds: string[] = [];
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
          // Ignore teardown errors
        }
      }
    }

    if (createdPaymentIds.length > 0) {
      await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } });
    }
    if (createdBookingIds.length > 0) {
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

  async function createAccountWithRole(role: PrismaUserRole) {
    const app = createApp({ env: testEnv, prisma });
    const email = `analytics-${role.toLowerCase()}-${crypto.randomUUID()}@eventx.test`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: 'Password123',
        fullName: `Analytics ${role}`,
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

  it('enforces ADMIN-only RBAC and validates filter query parameters', async () => {
    const app = createApp({ env: testEnv, prisma });
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER);
    const organizer = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const admin = await createAccountWithRole(PrismaUserRole.ADMIN);

    const unauth = await request(app).get('/api/v1/analytics/overview');
    expect(unauth.status).toBe(401);

    for (const token of [customer.token, organizer.token]) {
      const overviewForbidden = await request(app)
        .get('/api/v1/analytics/overview')
        .set('Authorization', `Bearer ${token}`);
      expect(overviewForbidden.status).toBe(403);

      const trendsForbidden = await request(app)
        .get('/api/v1/analytics/trends')
        .set('Authorization', `Bearer ${token}`);
      expect(trendsForbidden.status).toBe(403);

      const eventsForbidden = await request(app)
        .get('/api/v1/analytics/events')
        .set('Authorization', `Bearer ${token}`);
      expect(eventsForbidden.status).toBe(403);
    }

    const badDateRange = await request(app)
      .get('/api/v1/analytics/overview?from=2026-12-10&to=2026-12-01')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(badDateRange.status).toBe(400);

    const badEventId = await request(app)
      .get('/api/v1/analytics/events?eventId=not-a-uuid')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(badEventId.status).toBe(400);
  });

  it('computes accurate overview, daily trends, event performance, filters, and Redis cache hits', async () => {
    const redis = createRedisClient(testEnv.REDIS_URL, createLogger('silent'));
    redisClientsToClose.push(redis);
    await redis.connect();

    const app = createApp({ env: testEnv, prisma, redis });
    const organizer = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER);
    const admin = await createAccountWithRole(PrismaUserRole.ADMIN);

    const venue = await prisma.venue.create({
      data: {
        ownerId: organizer.userId,
        name: `Analytics Hall ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Bengaluru',
        address: '42 MG Road',
        totalCapacity: 4,
      },
    });
    createdVenueIds.push(venue.id);

    const venueSeats = await Promise.all(
      ['1', '2', '3', '4'].map((seatNumber) =>
        prisma.venueSeat.create({
          data: {
            venueId: venue.id,
            section: 'Main',
            rowLabel: 'A',
            seatNumber,
            seatCategory: 'STANDARD',
          },
        }),
      ),
    );

    const startsAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
    const endsAt = new Date(startsAt.getTime() + 3 * 60 * 60 * 1000);
    const event = await prisma.event.create({
      data: {
        organizerId: organizer.userId,
        venueId: venue.id,
        title: `Analytics Summit ${crypto.randomUUID().slice(0, 6)}`,
        slug: `analytics-summit-${crypto.randomUUID().slice(0, 8)}`,
        description: 'End-to-end analytics aggregation verification event.',
        category: 'Conference',
        status: 'PUBLISHED',
        startsAt,
        endsAt,
      },
    });
    createdEventIds.push(event.id);

    const eventSeats = await Promise.all(
      venueSeats.map((vs, idx) =>
        prisma.eventSeat.create({
          data: {
            eventId: event.id,
            venueSeatId: vs.id,
            status: idx < 2 ? PrismaSeatStatus.BOOKED : PrismaSeatStatus.AVAILABLE,
            priceMinor: 2500,
            currency: 'USD',
          },
        }),
      ),
    );

    const day1 = new Date('2026-12-01T10:00:00.000Z');
    const day2 = new Date('2026-12-02T14:30:00.000Z');

    // Day 1: Confirmed booking for 2 seats ($50.00 gross) + one failed retry + one succeeded payment
    const confirmedBooking = await prisma.booking.create({
      data: {
        userId: customer.userId,
        eventId: event.id,
        status: PrismaBookingStatus.CONFIRMED,
        totalMinor: 5000,
        currency: 'USD',
        expiresAt: new Date(day1.getTime() + 10 * 60 * 1000),
        confirmedAt: day1,
        createdAt: day1,
      },
    });
    createdBookingIds.push(confirmedBooking.id);

    await prisma.bookingItem.createMany({
      data: [
        {
          bookingId: confirmedBooking.id,
          eventSeatId: eventSeats[0]!.id,
          unitPriceMinor: 2500,
          currency: 'USD',
          createdAt: day1,
        },
        {
          bookingId: confirmedBooking.id,
          eventSeatId: eventSeats[1]!.id,
          unitPriceMinor: 2500,
          currency: 'USD',
          createdAt: day1,
        },
      ],
    });

    const failedRetry = await prisma.payment.create({
      data: {
        bookingId: confirmedBooking.id,
        userId: customer.userId,
        provider: 'sandbox',
        providerOrderId: `ord_fail_${crypto.randomUUID()}`,
        status: PrismaPaymentStatus.FAILED,
        amountMinor: 5000,
        currency: 'USD',
        attemptNumber: 1,
        failedAt: day1,
        createdAt: day1,
      },
    });
    createdPaymentIds.push(failedRetry.id);

    const succeededPayment = await prisma.payment.create({
      data: {
        bookingId: confirmedBooking.id,
        userId: customer.userId,
        provider: 'sandbox',
        providerOrderId: `ord_ok_${crypto.randomUUID()}`,
        providerPaymentId: `pay_ok_${crypto.randomUUID()}`,
        status: PrismaPaymentStatus.SUCCEEDED,
        amountMinor: 5000,
        currency: 'USD',
        attemptNumber: 2,
        succeededAt: day1,
        createdAt: day1,
      },
    });
    createdPaymentIds.push(succeededPayment.id);

    // Day 2: Cancelled booking whose $25.00 payment was refunded
    const cancelledBooking = await prisma.booking.create({
      data: {
        userId: customer.userId,
        eventId: event.id,
        status: PrismaBookingStatus.CANCELLED,
        totalMinor: 2500,
        currency: 'USD',
        expiresAt: new Date(day2.getTime() + 10 * 60 * 1000),
        cancelledAt: day2,
        createdAt: day2,
      },
    });
    createdBookingIds.push(cancelledBooking.id);

    await prisma.bookingItem.create({
      data: {
        bookingId: cancelledBooking.id,
        eventSeatId: eventSeats[2]!.id,
        unitPriceMinor: 2500,
        currency: 'USD',
        createdAt: day2,
      },
    });

    const refundedPayment = await prisma.payment.create({
      data: {
        bookingId: cancelledBooking.id,
        userId: customer.userId,
        provider: 'sandbox',
        providerOrderId: `ord_ref_${crypto.randomUUID()}`,
        providerPaymentId: `pay_ref_${crypto.randomUUID()}`,
        status: PrismaPaymentStatus.REFUNDED,
        amountMinor: 2500,
        currency: 'USD',
        attemptNumber: 1,
        refundedMinor: 2500,
        succeededAt: day2,
        refundedAt: day2,
        createdAt: day2,
      },
    });
    createdPaymentIds.push(refundedPayment.id);

    // 1. Overview filtered to eventId + 2-day window: MISS then HIT
    const overviewUrl = `/api/v1/analytics/overview?eventId=${event.id}&from=2026-12-01&to=2026-12-02`;
    const overview1 = await request(app)
      .get(overviewUrl)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(overview1.status).toBe(200);
    expect(overview1.headers['x-cache']).toBe('MISS');
    expect(overview1.body.data.events.totalEvents).toBe(1);
    expect(overview1.body.data.bookings.totalBookings).toBe(2);
    expect(overview1.body.data.bookings.confirmedBookings).toBe(1);
    expect(overview1.body.data.bookings.cancelledBookings).toBe(1);
    expect(overview1.body.data.bookings.totalSeatsBooked).toBe(2);
    expect(overview1.body.data.revenue.grossRevenueMinor).toBe(7500);
    expect(overview1.body.data.revenue.refundedMinor).toBe(2500);
    expect(overview1.body.data.revenue.netRevenueMinor).toBe(5000);
    expect(overview1.body.data.revenue.succeededCount).toBe(1);
    expect(overview1.body.data.revenue.failedCount).toBe(1);
    expect(overview1.body.data.revenue.refundedCount).toBe(1);

    const overview2 = await request(app)
      .get(overviewUrl)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(overview2.status).toBe(200);
    expect(overview2.headers['x-cache']).toBe('HIT');
    expect(overview2.body.data.revenue.netRevenueMinor).toBe(5000);

    // 2. Date window exclusion check (day 1 only)
    const day1Only = await request(app)
      .get(`/api/v1/analytics/overview?eventId=${event.id}&from=2026-12-01&to=2026-12-01`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(day1Only.status).toBe(200);
    expect(day1Only.body.data.bookings.totalBookings).toBe(1);
    expect(day1Only.body.data.revenue.grossRevenueMinor).toBe(5000);
    expect(day1Only.body.data.revenue.refundedMinor).toBe(0);
    expect(day1Only.body.data.revenue.netRevenueMinor).toBe(5000);

    // 3. Daily trends verification
    const trendsRes = await request(app)
      .get(`/api/v1/analytics/trends?eventId=${event.id}&from=2026-12-01&to=2026-12-02`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(trendsRes.status).toBe(200);
    expect(trendsRes.body.data.points).toEqual([
      {
        date: '2026-12-01',
        totalBookings: 1,
        confirmedBookings: 1,
        pendingPaymentBookings: 0,
        cancelledBookings: 0,
        expiredBookings: 0,
        grossRevenueMinor: 5000,
        refundedMinor: 0,
        netRevenueMinor: 5000,
      },
      {
        date: '2026-12-02',
        totalBookings: 1,
        confirmedBookings: 0,
        pendingPaymentBookings: 0,
        cancelledBookings: 1,
        expiredBookings: 0,
        grossRevenueMinor: 2500,
        refundedMinor: 2500,
        netRevenueMinor: 0,
      },
    ]);

    // 4. Event performance verification (2 of 4 seats booked => 0.5 occupancyRate)
    const perfRes = await request(app)
      .get(`/api/v1/analytics/events?eventId=${event.id}&from=2026-12-01&to=2026-12-02`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(perfRes.status).toBe(200);
    expect(perfRes.body.meta.totalItems).toBe(1);
    expect(perfRes.body.data.items).toHaveLength(1);
    expect(perfRes.body.data.items[0]).toMatchObject({
      eventId: event.id,
      totalSeats: 4,
      availableSeats: 2,
      heldSeats: 0,
      bookedSeats: 2,
      blockedSeats: 0,
      occupancyRate: 0.5,
      confirmedBookings: 1,
      cancelledBookings: 1,
      grossRevenueMinor: 7500,
      refundedMinor: 2500,
      netRevenueMinor: 5000,
      currency: 'USD',
    });
  });
});
