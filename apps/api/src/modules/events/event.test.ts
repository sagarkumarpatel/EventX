import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { AppEnv } from '../../config/env';
import { UserRole as PrismaUserRole, type PrismaClient } from '../../generated/prisma';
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

describe('Events Lifecycle & Discovery integration (PostgreSQL)', () => {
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
    const email = `event-${role.toLowerCase()}-${crypto.randomUUID()}@eventx.test`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: 'Password123',
        fullName: `Event ${role}`,
      });
    const userId = reg.body.data.user.id as string;
    createdUserIds.push(userId);

    if (role !== PrismaUserRole.CUSTOMER) {
      await prisma.user.update({
        where: { id: userId },
        data: { role },
      });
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
      await prisma.payment.deleteMany({
        where: { booking: { eventId: { in: createdEventIds } } },
      });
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

  it('forbids CUSTOMER from creating or managing events', async () => {
    const app = createApp({ env: testEnv, prisma });
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER);

    const res = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        venueId: crypto.randomUUID(),
        title: 'Unauthorized Concert',
        description: 'Customers cannot create events on the platform.',
        category: 'Music',
        startsAt: futureIso(24),
        endsAt: futureIso(27),
      });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('enforces publish validations, organizer ownership, and cancel lifecycle', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org1 = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const org2 = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const admin = await createAccountWithRole(PrismaUserRole.ADMIN);

    // Create venue without seats first
    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org1.token}`)
      .send({
        name: 'Symphony Dome',
        city: 'Hyderabad',
        address: '10 Jubilee Hills, Hyderabad',
        totalCapacity: 100,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    // Create draft event
    const createRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org1.token}`)
      .send({
        venueId,
        title: 'Neon Nights Tour',
        description: 'Live electronic and indie showcase at Symphony Dome.',
        category: 'Concert',
        imageUrl: 'https://example.com/neon-nights.jpg',
        startsAt: futureIso(48),
        endsAt: futureIso(52),
      });

    expect(createRes.status).toBe(201);
    const eventId = createRes.body.data.id as string;
    const slug = createRes.body.data.slug as string;
    createdEventIds.push(eventId);
    expect(createRes.body.data.status).toBe('DRAFT');

    // Draft is hidden from public detail, visible on /mine and /manage/:id
    const hiddenPublic = await request(app).get(`/api/v1/events/${slug}`);
    expect(hiddenPublic.status).toBe(404);

    const mineRes = await request(app)
      .get('/api/v1/events/mine')
      .set('Authorization', `Bearer ${org1.token}`);
    expect(mineRes.status).toBe(200);
    expect(mineRes.body.data.some((e: { id: string }) => e.id === eventId)).toBe(true);

    // Publish fails when venue has 0 seats
    const failPublish = await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org1.token}`);
    expect(failPublish.status).toBe(400);

    // Add a seat to the venue
    const addSeats = await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({
        seats: [{ section: 'Main', rowLabel: 'A', seatNumber: '1', seatCategory: 'VIP' }],
      });
    expect(addSeats.status).toBe(201);

    // Other organizer cannot update, publish, or cancel
    const forbiddenUpdate = await request(app)
      .patch(`/api/v1/events/${eventId}`)
      .set('Authorization', `Bearer ${org2.token}`)
      .send({ title: 'Hijacked Title' });
    expect(forbiddenUpdate.status).toBe(403);

    const forbiddenPublish = await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org2.token}`);
    expect(forbiddenPublish.status).toBe(403);

    // Publish without pricing fails cleanly
    const failNoPricing = await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org1.token}`);
    expect(failNoPricing.status).toBe(400);

    // Owner publishes cleanly with backend pricing
    const publishRes = await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({ defaultPriceMinor: 5000, currency: 'USD' });
    expect(publishRes.status).toBe(200);
    expect(publishRes.body.data.status).toBe('PUBLISHED');

    // Now visible publicly by slug
    const publicDetail = await request(app).get(`/api/v1/events/${slug}`);
    expect(publicDetail.status).toBe(200);
    expect(publicDetail.body.data.title).toBe('Neon Nights Tour');

    // Admin cannot use organizer cancel endpoint directly (must use /admin/events/:id/status moderation)
    const adminOrganizerCancel = await request(app)
      .post(`/api/v1/events/${eventId}/cancel`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminOrganizerCancel.status).toBe(403);

    // Owner organizer cancels the event
    const cancelRes = await request(app)
      .post(`/api/v1/events/${eventId}/cancel`)
      .set('Authorization', `Bearer ${org1.token}`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('CANCELLED');

    // Cancelled event cannot be edited and is hidden from public
    const editCancelled = await request(app)
      .patch(`/api/v1/events/${eventId}`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({ title: 'Should Fail' });
    expect(editCancelled.status).toBe(400);

    const afterCancelPublic = await request(app).get(`/api/v1/events/${eventId}`);
    expect(afterCancelPublic.status).toBe(404);
  });

  it('supports public search, category/city filtering, and pagination on published events', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org = await createAccountWithRole(PrismaUserRole.ORGANIZER);

    const uniqueTag = crypto.randomBytes(4).toString('hex');

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        name: `Filter Arena ${uniqueTag}`,
        city: `City${uniqueTag}`,
        address: '100 Park Avenue',
        totalCapacity: 50,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        seats: [{ section: 'GA', rowLabel: '1', seatNumber: '1', seatCategory: 'GENERAL' }],
      });

    const e1 = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        venueId,
        title: `Jazz Gala ${uniqueTag}`,
        description: 'An evening of classic and modern jazz performances.',
        category: `Jazz-${uniqueTag}`,
        startsAt: futureIso(24),
        endsAt: futureIso(27),
      });
    const e2 = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        venueId,
        title: `Tech Summit ${uniqueTag}`,
        description: 'Distributed systems and scalable architecture summit.',
        category: `Tech-${uniqueTag}`,
        startsAt: futureIso(72),
        endsAt: futureIso(76),
      });
    createdEventIds.push(e1.body.data.id as string, e2.body.data.id as string);

    await request(app)
      .post(`/api/v1/events/${e1.body.data.id}/publish`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ defaultPriceMinor: 2500, currency: 'USD' });
    await request(app)
      .post(`/api/v1/events/${e2.body.data.id}/publish`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ defaultPriceMinor: 3500, currency: 'USD' });

    // Filter by search keyword
    const searchRes = await request(app).get(`/api/v1/events?q=${uniqueTag}&page=1&limit=1`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data).toHaveLength(1);
    expect(searchRes.body.meta).toMatchObject({
      page: 1,
      limit: 1,
      totalItems: 2,
      totalPages: 2,
    });

    // Filter by category
    const catRes = await request(app).get(`/api/v1/events?category=Tech-${uniqueTag}`);
    expect(catRes.status).toBe(200);
    expect(catRes.body.data).toHaveLength(1);
    expect(catRes.body.data[0].title).toBe(`Tech Summit ${uniqueTag}`);

    // Filter by city
    const cityRes = await request(app).get(`/api/v1/events?city=City${uniqueTag}`);
    expect(cityRes.status).toBe(200);
    expect(cityRes.body.data).toHaveLength(2);
  });

  it('prevents an organizer from creating an event at another organizer venue (403)', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org1 = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const org2 = await createAccountWithRole(PrismaUserRole.ORGANIZER);

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org1.token}`)
      .send({
        name: 'Org1 Private Hall',
        city: 'Bengaluru',
        address: '10 MG Road',
        totalCapacity: 50,
      });
    expect(venueRes.status).toBe(201);
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    const crossOrgEventRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org2.token}`)
      .send({
        venueId,
        title: 'Unauthorized Venue Reuse',
        description: 'Attempting to use another organizer venue should fail.',
        category: 'Concert',
        startsAt: futureIso(24),
        endsAt: futureIso(26),
      });

    expect(crossOrgEventRes.status).toBe(403);
  });

  it('blocks direct organizer cancel when paid bookings exist, requires admin approval, supports reject/approve, refunds, and notifies', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const admin = await createAccountWithRole(PrismaUserRole.ADMIN);
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER);

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        name: 'Cancel Refund Hall',
        city: 'Chennai',
        address: '10 Anna Salai',
        totalCapacity: 50,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        seats: [
          { section: 'A', rowLabel: '1', seatNumber: '1', seatCategory: 'STANDARD' },
          { section: 'A', rowLabel: '1', seatNumber: '2', seatCategory: 'STANDARD' },
        ],
      });

    const eventRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        venueId,
        title: 'Refundable Concert',
        description: 'A concert with a confirmed paid booking before cancellation.',
        category: 'Concert',
        startsAt: futureIso(24),
        endsAt: futureIso(27),
      });
    const eventId = eventRes.body.data.id as string;
    createdEventIds.push(eventId);

    await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ defaultPriceMinor: 5000, currency: 'USD' });

    const seatsRes = await request(app).get(`/api/v1/events/${eventId}/seats`);
    const seatId = seatsRes.body.data.seats[0].id as string;
    const seat2Id = seatsRes.body.data.seats[1].id as string;

    const bookingRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `cancel-bk-${Date.now()}`)
      .send({ eventId, seatIds: [seatId] });
    expect(bookingRes.status).toBe(201);
    const bookingId = bookingRes.body.data.id as string;

    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `cancel-pay-${Date.now()}`)
      .send({ bookingId });
    expect(orderRes.status).toBe(201);
    const paymentId = orderRes.body.data.id as string;

    const simRes = await request(app)
      .post(`/api/v1/payments/${paymentId}/sandbox-complete`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ outcome: 'SUCCEEDED' });
    expect(simRes.status).toBe(200);

    // 1. Organizer cannot bypass admin approval via direct cancel (409)
    const directCancelRes = await request(app)
      .post(`/api/v1/events/${eventId}/cancel`)
      .set('Authorization', `Bearer ${org.token}`);
    expect(directCancelRes.status).toBe(409);

    // 2. Organizer submits cancellation request with reason (201)
    const reqCancelRes = await request(app)
      .post(`/api/v1/events/${eventId}/cancel-request`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ reason: 'Venue roof maintenance makes the event unsafe to host.' });
    expect(reqCancelRes.status).toBe(201);
    const requestId1 = reqCancelRes.body.data.id as string;
    expect(reqCancelRes.body.data.status).toBe('PENDING');

    // Duplicate pending request is blocked (409)
    const dupReqRes = await request(app)
      .post(`/api/v1/events/${eventId}/cancel-request`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ reason: 'Duplicate request should be rejected.' });
    expect(dupReqRes.status).toBe(409);

    // Non-admin cannot approve or reject (403)
    const orgApproveAttempt = await request(app)
      .patch(`/api/v1/admin/event-cancellation-requests/${requestId1}/review`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ decision: 'APPROVED' });
    expect(orgApproveAttempt.status).toBe(403);

    // 3. Admin rejects first request -> event stays PUBLISHED and seat 2 can still be booked
    const rejectRes = await request(app)
      .patch(`/api/v1/admin/event-cancellation-requests/${requestId1}/review`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ decision: 'REJECTED', adminNote: 'Please reschedule instead.' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.status).toBe('REJECTED');

    const stillPublic = await request(app).get(`/api/v1/events/${eventId}`);
    expect(stillPublic.status).toBe(200);
    expect(stillPublic.body.data.status).toBe('PUBLISHED');

    // 4. Organizer submits second request and Admin approves -> cancels, refunds, and notifies
    const reqCancel2Res = await request(app)
      .post(`/api/v1/events/${eventId}/cancel-request`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ reason: 'Artist cancelled tour dates due to medical emergency.' });
    expect(reqCancel2Res.status).toBe(201);
    const requestId2 = reqCancel2Res.body.data.id as string;

    const approveRes = await request(app)
      .patch(`/api/v1/admin/event-cancellation-requests/${requestId2}/review`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ decision: 'APPROVED', adminNote: 'Verified documentation.' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('APPROVED');
    expect(approveRes.body.data.cancellationSummary).toMatchObject({
      totalAffectedBookings: 1,
      refundedCount: 1,
      refundPendingCount: 0,
      failedRefundCount: 0,
    });

    // Customer still sees preserved booking and refunded payment in history
    const customerBooking = await request(app)
      .get(`/api/v1/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${customer.token}`);
    expect(customerBooking.status).toBe(200);
    expect(customerBooking.body.data.status).toBe('CANCELLED');

    const customerPayment = await request(app)
      .get(`/api/v1/payments/${paymentId}`)
      .set('Authorization', `Bearer ${customer.token}`);
    expect(customerPayment.status).toBe(200);
    expect(customerPayment.body.data.status).toBe('REFUNDED');

    // Outbox has event.cancelled and payment.refunded notifications
    const outboxEvents = await prisma.outboxEvent.findMany({
      where: { aggregateId: { in: [bookingId, paymentId] } },
      select: { eventType: true },
    });
    const types = outboxEvents.map((e) => e.eventType);
    expect(types).toContain('event.cancelled');
    expect(types).toContain('payment.refunded');

    // Cancelled event cannot be booked again
    const newBookingRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `after-cancel-${Date.now()}`)
      .send({ eventId, seatIds: [seat2Id] });
    expect(newBookingRes.status).toBe(400);
  });
});
