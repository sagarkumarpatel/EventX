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
import { hashPassword } from '../../shared/crypto';
import { ServiceUnavailableError } from '../../shared/errors';
import { signAccessToken } from '../../shared/jwt';
import type {
  PaymentProviderAdapter,
  ProviderCreateOrderInput,
} from './payment-provider.interface';
import { SandboxPaymentProvider } from './sandbox-payment.provider';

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
    INSTANCE_ID: 'api-resilience-test',
    TRUST_PROXY: 1,
    DB_CONNECTION_LIMIT: 15,
    DB_POOL_TIMEOUT_SECONDS: 10,
    EXTERNAL_CALL_TIMEOUT_MS: 200,
    CIRCUIT_BREAKER_FAILURE_THRESHOLD: 2,
    CIRCUIT_BREAKER_RESET_MS: 500,
  };
}

describe('ResilientPaymentProvider Circuit Breaker & Retry Integration', () => {
  const testEnv = resolveTestConfig();
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdVenueIds: string[] = [];
  const createdEventIds: string[] = [];
  const createdBookingIds: string[] = [];
  const createdPaymentIds: string[] = [];

  beforeAll(() => {
    prisma = createPrismaClient(testEnv.DATABASE_URL);
  });

  afterAll(async () => {
    if (createdPaymentIds.length > 0) {
      await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } });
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

  it('recovers transient gateway blips via retry, opens circuit on sustained outage, and heals via half-open probe', async () => {
    const innerSandbox = new SandboxPaymentProvider({
      webhookSecret: testEnv.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: testEnv.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    });

    let mode: 'FLAKY_ONCE' | 'OUTAGE' | 'HEALTHY' = 'FLAKY_ONCE';
    let adapterCalls = 0;

    const flakyAdapter: PaymentProviderAdapter = {
      providerName: innerSandbox.providerName,
      createOrder: async (input: ProviderCreateOrderInput) => {
        adapterCalls += 1;
        if (mode === 'FLAKY_ONCE' && adapterCalls === 1) {
          throw new ServiceUnavailableError('Temporary upstream 503');
        }
        if (mode === 'OUTAGE') {
          throw new ServiceUnavailableError('Payment gateway completely offline');
        }
        return innerSandbox.createOrder(input);
      },
      verifyWebhookSignature: (raw, sig) => innerSandbox.verifyWebhookSignature(raw, sig),
      parseWebhookEvent: (raw) => innerSandbox.parseWebhookEvent(raw),
      verifyPaymentWithProvider: (ordId, payId) =>
        innerSandbox.verifyPaymentWithProvider(ordId, payId),
      refundPayment: (input) => innerSandbox.refundPayment(input),
    };

    const app = createApp({ env: testEnv, prisma, paymentProvider: flakyAdapter });
    const passwordHash = await hashPassword('Password123', 4);

    const org = await prisma.user.create({
      data: {
        email: `cb-org-${crypto.randomUUID()}@eventx.test`,
        passwordHash,
        fullName: 'CB Org',
        role: PrismaUserRole.ORGANIZER,
      },
    });
    const cust = await prisma.user.create({
      data: {
        email: `cb-cust-${crypto.randomUUID()}@eventx.test`,
        passwordHash,
        fullName: 'CB Cust',
        role: PrismaUserRole.CUSTOMER,
      },
    });
    createdUserIds.push(org.id, cust.id);

    const orgToken = signAccessToken(
      { userId: org.id, role: org.role as unknown as import('@eventx/shared-types').UserRole },
      testEnv.JWT_ACCESS_SECRET,
      testEnv.JWT_ACCESS_TTL,
    );
    const custToken = signAccessToken(
      { userId: cust.id, role: cust.role as unknown as import('@eventx/shared-types').UserRole },
      testEnv.JWT_ACCESS_SECRET,
      testEnv.JWT_ACCESS_TTL,
    );

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        name: `CB Hall ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Mumbai',
        address: '10 Marine Drive',
        totalCapacity: 10,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        seats: [{ section: 'A', rowLabel: '1', seatNumber: '1', seatCategory: 'GENERAL' }],
      });

    const eventRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        venueId,
        title: 'Resilience Test Concert',
        description: 'Testing payment gateway retry and circuit breaker behavior.',
        category: 'Music',
        startsAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
        endsAt: new Date(Date.now() + 27 * 3600_000).toISOString(),
      });
    const eventId = eventRes.body.data.id as string;
    createdEventIds.push(eventId);

    await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({ defaultPriceMinor: 3000, currency: 'USD' });

    const seatsRes = await request(app).get(`/api/v1/events/${eventId}/seats`);
    const seatId = seatsRes.body.data.seats[0].id as string;

    const bookingRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${custToken}`)
      .set('Idempotency-Key', `cb-book-${crypto.randomUUID()}`)
      .send({ eventId, seatIds: [seatId] });
    expect(bookingRes.status).toBe(201);
    const bookingId = bookingRes.body.data.id as string;
    createdBookingIds.push(bookingId);

    // 1. Transient single failure recovers silently via retry -> 201
    const firstOrderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${custToken}`)
      .set('Idempotency-Key', `cb-ord-1-${crypto.randomUUID()}`)
      .send({ bookingId });
    expect(firstOrderRes.status).toBe(201);
    createdPaymentIds.push(firstOrderRes.body.data.id as string);
    expect(adapterCalls).toBe(2); // attempt 1 failed + attempt 2 succeeded

    // Create a second booking for testing OUTAGE -> OPEN -> HALF_OPEN -> CLOSED
    const venue2Res = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        name: `CB Hall 2 ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Mumbai',
        address: '11 Marine Drive',
        totalCapacity: 10,
      });
    const venue2Id = venue2Res.body.data.id as string;
    createdVenueIds.push(venue2Id);
    await request(app)
      .post(`/api/v1/venues/${venue2Id}/seats`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        seats: [{ section: 'A', rowLabel: '1', seatNumber: '1', seatCategory: 'GENERAL' }],
      });
    const ev2Res = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        venueId: venue2Id,
        title: 'Resilience Outage Concert',
        description: 'Testing circuit opening during payment outage.',
        category: 'Music',
        startsAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
        endsAt: new Date(Date.now() + 27 * 3600_000).toISOString(),
      });
    const ev2Id = ev2Res.body.data.id as string;
    createdEventIds.push(ev2Id);
    await request(app)
      .post(`/api/v1/events/${ev2Id}/publish`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({ defaultPriceMinor: 3000, currency: 'USD' });
    const seats2 = await request(app).get(`/api/v1/events/${ev2Id}/seats`);
    const seat2Id = seats2.body.data.seats[0].id as string;
    const booking2Res = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${custToken}`)
      .set('Idempotency-Key', `cb-book-2-${crypto.randomUUID()}`)
      .send({ eventId: ev2Id, seatIds: [seat2Id] });
    const booking2Id = booking2Res.body.data.id as string;
    createdBookingIds.push(booking2Id);

    // 2. Sustained outage trips CircuitBreaker after threshold (2 failed operations)
    mode = 'OUTAGE';
    const fail1 = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${custToken}`)
      .set('Idempotency-Key', `cb-fail-1-${crypto.randomUUID()}`)
      .send({ bookingId: booking2Id });
    expect(fail1.status).toBe(503);

    const fail2 = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${custToken}`)
      .set('Idempotency-Key', `cb-fail-2-${crypto.randomUUID()}`)
      .send({ bookingId: booking2Id });
    expect(fail2.status).toBe(503);

    const callsAtOpen = adapterCalls;

    // 3. Subsequent request while circuit OPEN short-circuits immediately (no adapter call!)
    const fastFail = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${custToken}`)
      .set('Idempotency-Key', `cb-fast-fail-${crypto.randomUUID()}`)
      .send({ bookingId: booking2Id });
    expect(fastFail.status).toBe(503);
    expect(fastFail.body.error.message).toMatch(/circuit OPEN/);
    expect(adapterCalls).toBe(callsAtOpen);

    const healthOpen = await request(app).get('/api/v1/health/resilience');
    expect(healthOpen.status).toBe(200);
    expect(healthOpen.body.data.circuitBreakers[0].state).toBe('OPEN');
    expect(healthOpen.body.data.circuitBreakers[0].totalShortCircuited).toBe(1);

    // 4. Gateway recovers + resetTimeoutMs elapses -> HALF_OPEN probe heals -> 201 + CLOSED
    mode = 'HEALTHY';
    await new Promise((resolve) => setTimeout(resolve, testEnv.CIRCUIT_BREAKER_RESET_MS + 50));

    const recoveredOrder = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${custToken}`)
      .set('Idempotency-Key', `cb-recover-${crypto.randomUUID()}`)
      .send({ bookingId: booking2Id });
    expect(recoveredOrder.status).toBe(201);
    createdPaymentIds.push(recoveredOrder.body.data.id as string);

    const healthClosed = await request(app).get('/api/v1/health/resilience');
    expect(healthClosed.status).toBe(200);
    expect(healthClosed.body.data.circuitBreakers[0].state).toBe('CLOSED');

    // Clean up failed payment records created during outage tests so FK delete in afterAll succeeds
    await prisma.payment.deleteMany({
      where: { bookingId: { in: [bookingId, booking2Id] } },
    });
  });
});
