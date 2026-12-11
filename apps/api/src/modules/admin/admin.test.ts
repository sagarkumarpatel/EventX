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
  EventStatus as PrismaEventStatus,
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
    INSTANCE_ID: 'api-admin-test',
    TRUST_PROXY: 1,
    DB_CONNECTION_LIMIT: 15,
    DB_POOL_TIMEOUT_SECONDS: 10,
    EXTERNAL_CALL_TIMEOUT_MS: 5_000,
    CIRCUIT_BREAKER_FAILURE_THRESHOLD: 5,
    CIRCUIT_BREAKER_RESET_MS: 30_000,
  };
}

describe('Admin Module Integration (PostgreSQL + Redis)', () => {
  const testEnv = resolveTestConfig();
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
          // Ignore teardown errors
        }
      }
    }

    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: {
          OR: [{ actorId: { in: createdUserIds } }, { targetId: { in: createdUserIds } }],
        },
      });
    }
    if (createdEventIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { targetId: { in: createdEventIds } },
      });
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
      await prisma.refreshToken.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }

    await prisma.$disconnect();
  });

  async function createAccountWithRole(role: PrismaUserRole) {
    const app = createApp({ env: testEnv, prisma });
    const email = `adminmod-${role.toLowerCase()}-${crypto.randomUUID()}@eventx.test`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: 'Password123',
        fullName: `AdminMod ${role}`,
      });
    const userId = reg.body.data.user.id as string;
    createdUserIds.push(userId);
    const setCookieHeader = reg.headers['set-cookie'];

    if (role !== PrismaUserRole.CUSTOMER) {
      await prisma.user.update({ where: { id: userId }, data: { role } });
      const login = await request(app).post('/api/v1/auth/login').send({
        email,
        password: 'Password123',
      });
      return {
        userId,
        email,
        token: login.body.data.accessToken as string,
        cookies: login.headers['set-cookie'],
      };
    }

    return {
      userId,
      email,
      token: reg.body.data.accessToken as string,
      cookies: setCookieHeader,
    };
  }

  it('enforces ADMIN-only RBAC across all admin management and audit endpoints', async () => {
    const app = createApp({ env: testEnv, prisma });
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER);
    const organizer = await createAccountWithRole(PrismaUserRole.ORGANIZER);

    const fakeUuid = crypto.randomUUID();
    const unauth = await request(app).get('/api/v1/admin/users');
    expect(unauth.status).toBe(401);

    for (const token of [customer.token, organizer.token]) {
      expect(
        (await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${token}`))
          .status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .patch(`/api/v1/admin/users/${fakeUuid}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ isActive: false })
        ).status,
      ).toBe(403);
      expect(
        (await request(app).get('/api/v1/admin/events').set('Authorization', `Bearer ${token}`))
          .status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .patch(`/api/v1/admin/events/${fakeUuid}/status`)
            .set('Authorization', `Bearer ${token}`)
            .send({ status: 'CANCELLED' })
        ).status,
      ).toBe(403);
      expect(
        (await request(app).get('/api/v1/admin/bookings').set('Authorization', `Bearer ${token}`))
          .status,
      ).toBe(403);
      expect(
        (await request(app).get('/api/v1/admin/audit-logs').set('Authorization', `Bearer ${token}`))
          .status,
      ).toBe(403);
    }
  });

  it('manages users with self-lockout guards, revokes refresh sessions, and writes audit logs', async () => {
    const app = createApp({ env: testEnv, prisma });
    const admin = await createAccountWithRole(PrismaUserRole.ADMIN);
    const target = await createAccountWithRole(PrismaUserRole.CUSTOMER);

    // Self-demotion / self-deactivation blocked
    const selfDeactivate = await request(app)
      .patch(`/api/v1/admin/users/${admin.userId}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ isActive: false });
    expect(selfDeactivate.status).toBe(400);

    const selfDemote = await request(app)
      .patch(`/api/v1/admin/users/${admin.userId}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ role: 'CUSTOMER' });
    expect(selfDemote.status).toBe(400);

    // List/filter target user by email search
    const listRes = await request(app)
      .get(`/api/v1/admin/users?search=${encodeURIComponent(target.email)}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].role).toBe('CUSTOMER');

    // Promote + suspend user with audit reason
    const updateRes = await request(app)
      .patch(`/api/v1/admin/users/${target.userId}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        role: 'ORGANIZER',
        isActive: false,
        reason: 'Policy review hold',
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.role).toBe('ORGANIZER');
    expect(updateRes.body.data.isActive).toBe(false);

    // Existing refresh token cookie and login are rejected immediately
    const targetCookies = Array.isArray(target.cookies)
      ? target.cookies
      : target.cookies
        ? [target.cookies]
        : [];
    const refreshAfterSuspend = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', targetCookies);
    expect(refreshAfterSuspend.status).toBe(401);

    const loginAfterSuspend = await request(app).post('/api/v1/auth/login').send({
      email: target.email,
      password: 'Password123',
    });
    expect(loginAfterSuspend.status).toBe(401);

    // Audit log recorded
    const auditRes = await request(app)
      .get(`/api/v1/admin/audit-logs?action=ADMIN_USER_UPDATED&actorId=${admin.userId}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(auditRes.status).toBe(200);
    const matching = (
      auditRes.body.data as Array<{ targetId: string; metadata: { reason?: string } }>
    ).find((entry) => entry.targetId === target.userId);
    expect(matching).toBeTruthy();
    expect(matching?.metadata.reason).toBe('Policy review hold');
  });

  it('lists events and bookings, cancels published event, invalidates Redis cache, and audits cancellation', async () => {
    const redis = createRedisClient(testEnv.REDIS_URL, createLogger('silent'));
    redisClientsToClose.push(redis);
    await redis.connect();

    const app = createApp({ env: testEnv, prisma, redis });
    const admin = await createAccountWithRole(PrismaUserRole.ADMIN);
    const organizer = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER);

    const venue = await prisma.venue.create({
      data: {
        ownerId: organizer.userId,
        name: `AdminVenue ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Pune',
        address: '100 FC Road',
        totalCapacity: 2,
      },
    });
    createdVenueIds.push(venue.id);

    const venueSeat = await prisma.venueSeat.create({
      data: {
        venueId: venue.id,
        section: 'A',
        rowLabel: '1',
        seatNumber: '1',
        seatCategory: 'STANDARD',
      },
    });

    const startsAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
    const endsAt = new Date(startsAt.getTime() + 2 * 60 * 60 * 1000);
    const event = await prisma.event.create({
      data: {
        organizerId: organizer.userId,
        venueId: venue.id,
        title: `ModerationFest ${crypto.randomUUID().slice(0, 6)}`,
        slug: `moderation-fest-${crypto.randomUUID().slice(0, 8)}`,
        description: 'Event created for admin oversight tests.',
        category: 'Music',
        status: PrismaEventStatus.PUBLISHED,
        startsAt,
        endsAt,
      },
    });
    createdEventIds.push(event.id);

    const eventSeat = await prisma.eventSeat.create({
      data: {
        eventId: event.id,
        venueSeatId: venueSeat.id,
        status: PrismaSeatStatus.BOOKED,
        priceMinor: 4000,
        currency: 'USD',
      },
    });

    const booking = await prisma.booking.create({
      data: {
        userId: customer.userId,
        eventId: event.id,
        status: PrismaBookingStatus.CONFIRMED,
        totalMinor: 4000,
        currency: 'USD',
        expiresAt: new Date(Date.now() + 600_000),
        confirmedAt: new Date(),
      },
    });
    createdBookingIds.push(booking.id);

    await prisma.bookingItem.create({
      data: {
        bookingId: booking.id,
        eventSeatId: eventSeat.id,
        unitPriceMinor: 4000,
        currency: 'USD',
      },
    });

    // Warm public event cache
    const cachedPublic = await request(app).get(`/api/v1/events/${event.id}`);
    expect(cachedPublic.status).toBe(200);
    const hitPublic = await request(app).get(`/api/v1/events/${event.id}`);
    expect(hitPublic.headers['x-cache']).toBe('HIT');

    // Admin events & bookings listing
    const eventsRes = await request(app)
      .get(`/api/v1/admin/events?organizerId=${organizer.userId}&status=PUBLISHED`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(eventsRes.status).toBe(200);
    expect(eventsRes.body.data).toHaveLength(1);
    expect(eventsRes.body.data[0].totalBookings).toBe(1);
    expect(eventsRes.body.data[0].confirmedBookings).toBe(1);

    const bookingsRes = await request(app)
      .get(`/api/v1/admin/bookings?eventId=${event.id}&status=CONFIRMED`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(bookingsRes.status).toBe(200);
    expect(bookingsRes.body.data).toHaveLength(1);
    expect(bookingsRes.body.data[0]).toMatchObject({
      id: booking.id,
      userEmail: customer.email,
      eventTitle: event.title,
      itemCount: 1,
      totalMinor: 4000,
    });

    // Reject non-CANCELLED moderation
    const publishAttempt = await request(app)
      .patch(`/api/v1/admin/events/${event.id}/status`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'PUBLISHED' });
    expect(publishAttempt.status).toBe(400);

    // Admin cancels event -> invalidates public cache and writes audit log
    const cancelRes = await request(app)
      .patch(`/api/v1/admin/events/${event.id}/status`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'CANCELLED', reason: 'Safety inspection' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('CANCELLED');

    // Public detail cache invalidated (cancelled event no longer returned from public cache)
    const afterCancelPublic = await request(app).get(`/api/v1/events/${event.id}`);
    expect(afterCancelPublic.status).toBe(404);

    // Audit log recorded
    const auditRes = await request(app)
      .get(`/api/v1/admin/audit-logs?action=ADMIN_EVENT_CANCELLED&targetType=EVENT`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(auditRes.status).toBe(200);
    expect(
      (auditRes.body.data as Array<{ targetId: string }>).some((l) => l.targetId === event.id),
    ).toBe(true);
  });
});
