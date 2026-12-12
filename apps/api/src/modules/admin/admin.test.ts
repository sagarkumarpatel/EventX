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
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: createdBookingIds } } });
      await prisma.payment.deleteMany({ where: { bookingId: { in: createdBookingIds } } });
      await prisma.bookingItem.deleteMany({ where: { bookingId: { in: createdBookingIds } } });
      await prisma.booking.deleteMany({ where: { id: { in: createdBookingIds } } });
    }
    if (createdEventIds.length > 0) {
      await prisma.notification.deleteMany({ where: { eventId: { in: createdEventIds } } });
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

  it('auto-cancels active events & invalidates cache when suspending an organizer, and exposes paid bookings for refunds', async () => {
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
        name: `SuspendVenue ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Delhi',
        address: '10 Connaught Place',
        totalCapacity: 2,
      },
    });
    createdVenueIds.push(venue.id);

    const venueSeat = await prisma.venueSeat.create({
      data: {
        venueId: venue.id,
        section: 'VIP',
        rowLabel: '1',
        seatNumber: '1',
        seatCategory: 'VIP',
      },
    });

    const startsAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
    const endsAt = new Date(startsAt.getTime() + 2 * 60 * 60 * 1000);
    const publishedEvent = await prisma.event.create({
      data: {
        organizerId: organizer.userId,
        venueId: venue.id,
        title: `SuspendedOrgShow ${crypto.randomUUID().slice(0, 6)}`,
        slug: `suspended-org-show-${crypto.randomUUID().slice(0, 8)}`,
        description: 'Event expected to auto-cancel on organizer suspension.',
        category: 'Concert',
        status: PrismaEventStatus.PUBLISHED,
        startsAt,
        endsAt,
      },
    });
    createdEventIds.push(publishedEvent.id);

    const eventSeat = await prisma.eventSeat.create({
      data: {
        eventId: publishedEvent.id,
        venueSeatId: venueSeat.id,
        status: PrismaSeatStatus.BOOKED,
        priceMinor: 7500,
        currency: 'USD',
      },
    });

    const booking = await prisma.booking.create({
      data: {
        userId: customer.userId,
        eventId: publishedEvent.id,
        status: PrismaBookingStatus.CONFIRMED,
        totalMinor: 7500,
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
        unitPriceMinor: 7500,
        currency: 'USD',
      },
    });

    const payment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        userId: customer.userId,
        provider: 'sandbox',
        providerOrderId: `ord-${crypto.randomUUID()}`,
        providerPaymentId: `pay-${crypto.randomUUID()}`,
        status: 'SUCCEEDED',
        amountMinor: 7500,
        currency: 'USD',
        succeededAt: new Date(),
      },
    });

    // Warm Redis cache for the published event
    const preSuspend = await request(app).get(`/api/v1/events/${publishedEvent.id}`);
    expect(preSuspend.status).toBe(200);

    // Suspend organizer -> auto-cancels active events & invalidates cache
    const suspendRes = await request(app)
      .patch(`/api/v1/admin/users/${organizer.userId}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ isActive: false, reason: 'Fraud policy breach' });
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.data.isActive).toBe(false);

    const dbEvent = await prisma.event.findUniqueOrThrow({ where: { id: publishedEvent.id } });
    expect(dbEvent.status).toBe(PrismaEventStatus.CANCELLED);

    const postSuspendPublic = await request(app).get(`/api/v1/events/${publishedEvent.id}`);
    expect(postSuspendPublic.status).toBe(404);

    // Admin sees paid bookings on cancelled event with latestPayment ready for refund
    const paidCancelledRes = await request(app)
      .get(
        `/api/v1/admin/bookings?eventId=${publishedEvent.id}&eventStatus=CANCELLED&status=CONFIRMED`,
      )
      .set('Authorization', `Bearer ${admin.token}`);
    expect(paidCancelledRes.status).toBe(200);
    expect(paidCancelledRes.body.data).toHaveLength(1);
    expect(paidCancelledRes.body.data[0]).toMatchObject({
      id: booking.id,
      userEmail: customer.email,
      eventStatus: 'CANCELLED',
      status: 'CONFIRMED',
      latestPayment: {
        id: payment.id,
        status: 'SUCCEEDED',
        amountMinor: 7500,
      },
    });
  });

  it('provides strictly event-scoped overview, payments, refunds, and notifications to ADMIN', async () => {
    const app = createApp({ env: testEnv, prisma });
    const admin = await createAccountWithRole(PrismaUserRole.ADMIN);
    const organizer = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER);

    const venue = await prisma.venue.create({
      data: {
        ownerId: organizer.userId,
        name: 'Scoped Admin Venue',
        city: 'Austin',
        address: '200 Congress Ave',
        totalCapacity: 50,
      },
    });
    createdVenueIds.push(venue.id);

    const event1 = await prisma.event.create({
      data: {
        organizerId: organizer.userId,
        venueId: venue.id,
        title: 'Event One Payments',
        slug: `event-one-${crypto.randomBytes(3).toString('hex')}`,
        description: 'Event one for admin scoping test.',
        category: 'Concert',
        status: PrismaEventStatus.PUBLISHED,
        startsAt: new Date(Date.now() + 24 * 3600_000),
        endsAt: new Date(Date.now() + 27 * 3600_000),
      },
    });
    const event2 = await prisma.event.create({
      data: {
        organizerId: organizer.userId,
        venueId: venue.id,
        title: 'Event Two Payments',
        slug: `event-two-${crypto.randomBytes(3).toString('hex')}`,
        description: 'Event two for admin scoping test.',
        category: 'Concert',
        status: PrismaEventStatus.PUBLISHED,
        startsAt: new Date(Date.now() + 48 * 3600_000),
        endsAt: new Date(Date.now() + 51 * 3600_000),
      },
    });
    createdEventIds.push(event1.id, event2.id);

    const booking1 = await prisma.booking.create({
      data: {
        userId: customer.userId,
        eventId: event1.id,
        status: PrismaBookingStatus.CONFIRMED,
        totalMinor: 5000,
        currency: 'USD',
        expiresAt: new Date(Date.now() + 600_000),
        confirmedAt: new Date(),
      },
    });
    const booking2 = await prisma.booking.create({
      data: {
        userId: customer.userId,
        eventId: event2.id,
        status: PrismaBookingStatus.CONFIRMED,
        totalMinor: 9000,
        currency: 'USD',
        expiresAt: new Date(Date.now() + 600_000),
        confirmedAt: new Date(),
      },
    });
    createdBookingIds.push(booking1.id, booking2.id);

    await prisma.payment.create({
      data: {
        bookingId: booking1.id,
        userId: customer.userId,
        provider: 'sandbox',
        providerOrderId: `ord_e1_${crypto.randomBytes(4).toString('hex')}`,
        providerPaymentId: `pay_e1_${crypto.randomBytes(4).toString('hex')}`,
        status: 'SUCCEEDED',
        amountMinor: 5000,
        currency: 'USD',
        succeededAt: new Date(),
      },
    });
    await prisma.payment.create({
      data: {
        bookingId: booking2.id,
        userId: customer.userId,
        provider: 'sandbox',
        providerOrderId: `ord_e2_${crypto.randomBytes(4).toString('hex')}`,
        providerPaymentId: `pay_e2_${crypto.randomBytes(4).toString('hex')}`,
        status: 'REFUNDED',
        amountMinor: 9000,
        refundedMinor: 9000,
        currency: 'USD',
        refundedAt: new Date(),
      },
    });

    await prisma.notification.create({
      data: {
        outboxEventId: crypto.randomUUID(),
        userId: customer.userId,
        eventId: event1.id,
        recipientEmail: customer.email,
        eventType: 'booking.confirmed',
        subject: 'Event One Confirmed',
        body: 'Event one confirmed',
        status: 'SENT',
        sentAt: new Date(),
      },
    });
    await prisma.notification.create({
      data: {
        outboxEventId: crypto.randomUUID(),
        userId: customer.userId,
        eventId: event2.id,
        recipientEmail: customer.email,
        eventType: 'payment.refunded',
        subject: 'Event Two Refunded',
        body: 'Event two refunded',
        status: 'SENT',
        sentAt: new Date(),
      },
    });

    // Non-admin blocked
    const custPayments = await request(app)
      .get('/api/v1/admin/payments')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(custPayments.status).toBe(403);

    // Event 1 overview
    const overview1 = await request(app)
      .get(`/api/v1/admin/events/${event1.id}/overview`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(overview1.status).toBe(200);
    expect(overview1.body.data.paymentTotals).toMatchObject({
      successfulCount: 1,
      grossCollectedMinor: 5000,
      totalRefundedMinor: 0,
      netCollectedMinor: 5000,
    });
    expect(overview1.body.data.notificationCount).toBe(1);

    // Event 1 payments strictly scoped to event1
    const pay1 = await request(app)
      .get(`/api/v1/admin/payments?eventId=${event1.id}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(pay1.status).toBe(200);
    expect(pay1.body.data.payments).toHaveLength(1);
    expect(pay1.body.data.payments[0].eventId).toBe(event1.id);

    // Event 1 notifications strictly scoped to event1 (no mixing with event2)
    const notif1 = await request(app)
      .get(`/api/v1/admin/notifications?eventId=${event1.id}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(notif1.status).toBe(200);
    expect(notif1.body.data).toHaveLength(1);
    expect(notif1.body.data[0].eventId).toBe(event1.id);
    expect(notif1.body.data[0].subject).toBe('Event One Confirmed');
  });

  it('lists expired/published/cancelled events and enforces financial clearance on ADMIN event deletion', async () => {
    const app = createApp({ env: testEnv, prisma });
    const admin = await createAccountWithRole(PrismaUserRole.ADMIN);
    const organizer = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER);

    const venue = await prisma.venue.create({
      data: {
        ownerId: organizer.userId,
        name: 'Delete Check Venue',
        city: 'Mumbai',
        address: '1 Marine Drive',
        totalCapacity: 50,
      },
    });
    createdVenueIds.push(venue.id);

    const activeEvent = await prisma.event.create({
      data: {
        organizerId: organizer.userId,
        venueId: venue.id,
        title: 'Active Future Event',
        slug: `active-fut-${crypto.randomBytes(3).toString('hex')}`,
        description: 'Active event that cannot be deleted directly.',
        category: 'Concert',
        status: PrismaEventStatus.PUBLISHED,
        startsAt: new Date(Date.now() + 24 * 3600_000),
        endsAt: new Date(Date.now() + 27 * 3600_000),
      },
    });

    const expiredEvent = await prisma.event.create({
      data: {
        organizerId: organizer.userId,
        venueId: venue.id,
        title: 'Expired Past Event',
        slug: `expired-past-${crypto.randomBytes(3).toString('hex')}`,
        description: 'Expired event ready for admin listing and deletion.',
        category: 'Concert',
        status: PrismaEventStatus.PUBLISHED,
        startsAt: new Date(Date.now() - 48 * 3600_000),
        endsAt: new Date(Date.now() - 24 * 3600_000),
      },
    });

    const cancelledPendingRefundEvent = await prisma.event.create({
      data: {
        organizerId: organizer.userId,
        venueId: venue.id,
        title: 'Cancelled Pending Refund Event',
        slug: `cancel-pend-${crypto.randomBytes(3).toString('hex')}`,
        description: 'Cancelled event with unresolved refund.',
        category: 'Concert',
        status: PrismaEventStatus.CANCELLED,
        startsAt: new Date(Date.now() + 24 * 3600_000),
        endsAt: new Date(Date.now() + 27 * 3600_000),
      },
    });
    createdEventIds.push(activeEvent.id, expiredEvent.id, cancelledPendingRefundEvent.id);

    const booking = await prisma.booking.create({
      data: {
        userId: customer.userId,
        eventId: cancelledPendingRefundEvent.id,
        status: PrismaBookingStatus.REFUND_PENDING,
        totalMinor: 4000,
        currency: 'USD',
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    createdBookingIds.push(booking.id);

    const payment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        userId: customer.userId,
        provider: 'sandbox',
        providerOrderId: `ord_del_${crypto.randomBytes(4).toString('hex')}`,
        providerPaymentId: `pay_del_${crypto.randomBytes(4).toString('hex')}`,
        status: 'REFUND_PENDING',
        amountMinor: 4000,
        currency: 'USD',
      },
    });

    // Admin filter by EXPIRED returns expiredEvent with isExpired: true
    const expiredList = await request(app)
      .get('/api/v1/admin/events?status=EXPIRED')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(expiredList.status).toBe(200);
    const foundExpired = expiredList.body.data.find(
      (e: { id: string }) => e.id === expiredEvent.id,
    );
    expect(foundExpired).toMatchObject({ id: expiredEvent.id, isExpired: true });

    // Organizer cannot delete events (403)
    const orgDeleteRes = await request(app)
      .delete(`/api/v1/admin/events/${expiredEvent.id}`)
      .set('Authorization', `Bearer ${organizer.token}`);
    expect(orgDeleteRes.status).toBe(403);

    // 1. Gateway failure leaves deletion pending (REFUND_FAILED) and disables new bookings
    const failingApp = createApp({
      env: testEnv,
      prisma,
      paymentProvider: {
        providerName: 'mock-failing',
        createOrder: async () => ({
          providerOrderId: 'o1',
          providerPaymentId: 'p1',
          status: 'PENDING',
          checkoutUrl: 'http://localhost',
        }),
        verifyWebhookSignature: () => {},
        parseWebhookEvent: () => {
          throw new Error('not used');
        },
        verifyPaymentWithProvider: async () => ({
          status: 'PENDING',
          providerOrderId: 'o1',
          providerPaymentId: 'p1',
          amountMinor: 4000,
          currency: 'USD',
        }),
        refundPayment: async () => {
          throw new Error('Gateway timeout');
        },
      },
    });

    const pendingDeleteRes = await request(failingApp)
      .delete(`/api/v1/admin/events/${cancelledPendingRefundEvent.id}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(pendingDeleteRes.status).toBe(200);
    expect(pendingDeleteRes.body.data).toMatchObject({
      deletedId: cancelledPendingRefundEvent.id,
      deleted: false,
      deletionStatus: 'DELETION_PENDING_REFUNDS',
      refundFailedCount: 1,
    });

    const failedPayment = await prisma.payment.findUnique({ where: { id: payment.id } });
    expect(failedPayment?.status).toBe('REFUND_FAILED');

    // 2. Retrying deletion with healthy gateway settles REFUND_FAILED -> REFUNDED and finalizes deletion
    const retryDeleteRes = await request(app)
      .delete(`/api/v1/admin/events/${cancelledPendingRefundEvent.id}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(retryDeleteRes.status).toBe(200);
    expect(retryDeleteRes.body.data).toMatchObject({
      deletedId: cancelledPendingRefundEvent.id,
      deleted: true,
      deletionStatus: 'DELETED',
      refundedCount: 1,
      refundPendingCount: 0,
      refundFailedCount: 0,
    });

    // 3. Admin permanently deletes active PUBLISHED event with CONFIRMED paid booking -> auto-refunds & archives
    const activeBooking = await prisma.booking.create({
      data: {
        userId: customer.userId,
        eventId: activeEvent.id,
        status: PrismaBookingStatus.CONFIRMED,
        totalMinor: 6000,
        currency: 'USD',
        expiresAt: new Date(Date.now() + 600_000),
        confirmedAt: new Date(),
      },
    });
    createdBookingIds.push(activeBooking.id);

    const activePayment = await prisma.payment.create({
      data: {
        bookingId: activeBooking.id,
        userId: customer.userId,
        provider: 'sandbox',
        providerOrderId: `ord_act_${crypto.randomBytes(4).toString('hex')}`,
        providerPaymentId: `pay_act_${crypto.randomBytes(4).toString('hex')}`,
        status: 'SUCCEEDED',
        amountMinor: 6000,
        currency: 'USD',
        succeededAt: new Date(),
      },
    });

    const activeDeleteRes = await request(app)
      .delete(`/api/v1/admin/events/${activeEvent.id}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(activeDeleteRes.status).toBe(200);
    expect(activeDeleteRes.body.data).toMatchObject({
      deletedId: activeEvent.id,
      deleted: true,
      deletionStatus: 'DELETED',
      refundedCount: 1,
    });

    // Financial records, notifications, & audit log are preserved
    const preservedPayment = await prisma.payment.findUnique({ where: { id: activePayment.id } });
    expect(preservedPayment?.status).toBe('REFUNDED');
    const deleteAudit = await prisma.auditLog.findFirst({
      where: { targetId: activeEvent.id, action: 'ADMIN_EVENT_DELETED' },
    });
    expect(deleteAudit).not.toBeNull();
    const outbox = await prisma.outboxEvent.findMany({
      where: { aggregateId: { in: [activeBooking.id, activePayment.id] } },
      select: { eventType: true },
    });
    expect(outbox.map((o) => o.eventType)).toContain('event.cancelled');
    expect(outbox.map((o) => o.eventType)).toContain('payment.refunded');

    // Archived event no longer appears in /admin/events or /events
    const afterList = await request(app)
      .get('/api/v1/admin/events')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(afterList.body.data.some((e: { id: string }) => e.id === activeEvent.id)).toBe(false);
  });
});
