import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BookingStatus, PaymentStatus, SeatStatus } from '@eventx/shared-types';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { AppEnv } from '../../config/env';
import {
  BookingStatus as PrismaBookingStatus,
  SeatStatus as PrismaSeatStatus,
  UserRole as PrismaUserRole,
  type PrismaClient,
} from '../../generated/prisma';
import { createPrismaClient } from '../../infrastructure/prisma';
import type { PaymentProviderAdapter } from './payment-provider.interface';
import { SandboxPaymentProvider } from './sandbox-payment.provider';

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

describe('Payments module & Sandbox Provider integration (PostgreSQL)', () => {
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdVenueIds: string[] = [];
  const createdEventIds: string[] = [];
  const createdBookingIds: string[] = [];
  const createdPaymentIds: string[] = [];
  const createdProviderEventIds: string[] = [];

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
    const email = `pay-${role.toLowerCase()}-${crypto.randomUUID()}@eventx.test`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: 'Password123',
        fullName: `Payment ${role}`,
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

  async function setupPendingBooking(sandboxProvider?: SandboxPaymentProvider) {
    const provider =
      sandboxProvider ??
      new SandboxPaymentProvider({
        webhookSecret: testEnv.PAYMENT_WEBHOOK_SECRET,
        toleranceSeconds: testEnv.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
      });
    const app = createApp({ env: testEnv, prisma, paymentProvider: provider });

    const org = await createAccountWithRole(PrismaUserRole.ORGANIZER, app);
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER, app);

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        name: `Payment Arena ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Hyderabad',
        address: '10 HITEC City',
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
          { section: 'Main', rowLabel: 'B', seatNumber: '1', seatCategory: 'STANDARD' },
        ],
      });

    const evtRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        venueId,
        title: `Payment Gala ${crypto.randomUUID().slice(0, 6)}`,
        description: 'Payment order, verification, and retry integration event.',
        category: 'Concert',
        startsAt: futureIso(48),
        endsAt: futureIso(51),
      });
    const eventId = evtRes.body.data.id as string;
    createdEventIds.push(eventId);

    await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ defaultPriceMinor: 8500, currency: 'USD' });

    const seatsRes = await request(app).get(`/api/v1/events/${eventId}/seats`);
    const seat1Id = seatsRes.body.data.seats[0].id as string;
    const seat2Id = seatsRes.body.data.seats[1].id as string;

    const booking1Res = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `book-1-${crypto.randomUUID()}`)
      .send({ eventId, seatIds: [seat1Id] });
    const booking1Id = booking1Res.body.data.id as string;
    createdBookingIds.push(booking1Id);

    const booking2Res = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `book-2-${crypto.randomUUID()}`)
      .send({ eventId, seatIds: [seat2Id] });
    const booking2Id = booking2Res.body.data.id as string;
    createdBookingIds.push(booking2Id);

    return { app, provider, customer, eventId, seat1Id, seat2Id, booking1Id, booking2Id };
  }

  beforeAll(() => {
    prisma = createPrismaClient(testEnv.DATABASE_URL);
  });

  afterAll(async () => {
    if (createdProviderEventIds.length > 0) {
      await prisma.webhookEvent.deleteMany({
        where: { providerEventId: { in: createdProviderEventIds } },
      });
    }
    if (createdBookingIds.length > 0 || createdPaymentIds.length > 0) {
      await prisma.outboxEvent.deleteMany({
        where: { aggregateId: { in: [...createdBookingIds, ...createdPaymentIds] } },
      });
      await prisma.auditLog.deleteMany({
        where: { targetId: { in: [...createdBookingIds, ...createdPaymentIds] } },
      });
    }
    if (createdPaymentIds.length > 0) {
      await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } });
    }
    if (createdBookingIds.length > 0) {
      await prisma.payment.deleteMany({ where: { bookingId: { in: createdBookingIds } } });
      await prisma.booking.deleteMany({ where: { id: { in: createdBookingIds } } });
    }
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

  it('verifies HMAC-SHA256 webhook signatures and rejects forged or expired payloads', () => {
    const provider = new SandboxPaymentProvider({
      webhookSecret: testEnv.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: 300,
    });
    const rawBody = Buffer.from(
      JSON.stringify({ eventType: 'payment.succeeded', amountMinor: 8500 }),
    );
    const validSig = provider.signWebhookPayload(rawBody);

    expect(() => provider.verifyWebhookSignature(rawBody, validSig)).not.toThrow();
    expect(() => provider.verifyWebhookSignature(rawBody, undefined)).toThrow(/Missing/);
    expect(() => provider.verifyWebhookSignature(rawBody, 't=1700000000,v1=deadbeef')).toThrow(
      /tolerance/,
    );

    const oldSig = provider.signWebhookPayload(rawBody, Math.floor(Date.now() / 1000) - 600);
    expect(() => provider.verifyWebhookSignature(rawBody, oldSig)).toThrow(/tolerance/);

    const forgedSig = validSig.replace(/.$/, (ch) => (ch === 'a' ? 'b' : 'a'));
    expect(() => provider.verifyWebhookSignature(rawBody, forgedSig)).toThrow(/Invalid/);
  });

  it('creates server-priced payment order, enforces idempotency replay/conflict, and blocks duplicate active charges', async () => {
    const { app, customer, booking1Id, booking2Id } = await setupPendingBooking();
    const otherCustomer = await createAccountWithRole(PrismaUserRole.CUSTOMER, app);

    // Other customer cannot create order for foreign booking
    const forbiddenOrder = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${otherCustomer.token}`)
      .set('Idempotency-Key', `pay-forb-${crypto.randomUUID()}`)
      .send({ bookingId: booking1Id });
    expect(forbiddenOrder.status).toBe(403);

    // Customer creates payment order with Idempotency-Key
    const idemKey = `pay-idem-${crypto.randomUUID()}`;
    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ bookingId: booking1Id });

    expect(orderRes.status).toBe(201);
    const paymentId = orderRes.body.data.id as string;
    createdPaymentIds.push(paymentId);

    expect(orderRes.body.data.status).toBe(PaymentStatus.PROCESSING);
    expect(orderRes.body.data.amountMinor).toBe(8500);
    expect(orderRes.body.data.currency).toBe('USD');
    expect(orderRes.body.data.attemptNumber).toBe(1);
    expect(orderRes.body.data.providerOrderId).toMatch(/^sb_ord_/);

    // Exact replay returns stored 201 + X-Idempotent-Replay header
    const replayRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ bookingId: booking1Id });
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers['x-idempotent-replay']).toBe('true');
    expect(replayRes.body.data.id).toBe(paymentId);

    // Reusing same Idempotency-Key for different booking returns 409
    const mismatchRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ bookingId: booking2Id });
    expect(mismatchRes.status).toBe(409);

    // Different Idempotency-Key while attempt 1 is still PROCESSING is blocked with 409
    const duplicateActive = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `pay-dup-${crypto.randomUUID()}`)
      .send({ bookingId: booking1Id });
    expect(duplicateActive.status).toBe(409);

    // Ownership checks on GET /payments and GET /payments/:id
    const otherGet = await request(app)
      .get(`/api/v1/payments/${paymentId}`)
      .set('Authorization', `Bearer ${otherCustomer.token}`);
    expect(otherGet.status).toBe(403);

    const listRes = await request(app)
      .get(`/api/v1/payments?bookingId=${booking1Id}`)
      .set('Authorization', `Bearer ${customer.token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].id).toBe(paymentId);
  });

  it('supports verification sync on FAILED payment, safe retry (attemptNumber = 2), and gateway outage cleanup', async () => {
    const sandbox = new SandboxPaymentProvider({
      webhookSecret: testEnv.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: testEnv.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    });
    const { app, customer, booking1Id, booking2Id } = await setupPendingBooking(sandbox);

    const attempt1Res = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `pay-retry-1-${crypto.randomUUID()}`)
      .send({ bookingId: booking1Id });
    expect(attempt1Res.status).toBe(201);
    const attempt1Id = attempt1Res.body.data.id as string;
    const providerOrderId = attempt1Res.body.data.providerOrderId as string;
    createdPaymentIds.push(attempt1Id);

    // Simulate gateway decline on attempt 1 and synchronize via server-side /verify
    sandbox.setOrderOutcome(providerOrderId, 'FAILED', 'Insufficient funds');
    const verifyRes = await request(app)
      .get(`/api/v1/payments/${attempt1Id}/verify`)
      .set('Authorization', `Bearer ${customer.token}`);

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.synchronized).toBe(true);
    expect(verifyRes.body.data.providerStatus).toBe('FAILED');
    expect(verifyRes.body.data.payment.status).toBe(PaymentStatus.FAILED);
    expect(verifyRes.body.data.payment.failureReason).toBe('Insufficient funds');

    // Customer retries payment safely for the still-held booking -> attemptNumber = 2
    const attempt2Res = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `pay-retry-2-${crypto.randomUUID()}`)
      .send({ bookingId: booking1Id });

    expect(attempt2Res.status).toBe(201);
    createdPaymentIds.push(attempt2Res.body.data.id as string);
    expect(attempt2Res.body.data.attemptNumber).toBe(2);
    expect(attempt2Res.body.data.status).toBe(PaymentStatus.PROCESSING);

    // Gateway outage on createOrder transitions temporary PENDING row to FAILED so user isn't locked out
    const failingAdapter: PaymentProviderAdapter = {
      providerName: 'sandbox',
      createOrder: async () => {
        throw new Error('Gateway connection timeout');
      },
      verifyWebhookSignature: () => undefined,
      parseWebhookEvent: () => {
        throw new Error('unused');
      },
      verifyPaymentWithProvider: async () => {
        throw new Error('unused');
      },
      refundPayment: async () => {
        throw new Error('unused');
      },
    };
    const appWithOutage = createApp({ env: testEnv, prisma, paymentProvider: failingAdapter });

    const outageRes = await request(appWithOutage)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `pay-outage-${crypto.randomUUID()}`)
      .send({ bookingId: booking2Id });
    expect(outageRes.status).toBe(500);

    // Retry on booking2 with healthy provider succeeds immediately with attemptNumber = 2
    const recoveryOrderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `pay-recover-${crypto.randomUUID()}`)
      .send({ bookingId: booking2Id });
    expect(recoveryOrderRes.status).toBe(201);
    expect(recoveryOrderRes.body.data.attemptNumber).toBe(2);
    createdPaymentIds.push(recoveryOrderRes.body.data.id as string);
  });

  it('confirms booking on signed webhook, deduplicates replays, and leaves failed payment holds retryable', async () => {
    const sandbox = new SandboxPaymentProvider({
      webhookSecret: testEnv.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: testEnv.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    });
    const { app, customer, seat1Id, seat2Id, booking1Id, booking2Id } =
      await setupPendingBooking(sandbox);

    const order1Res = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `wh-ord-1-${crypto.randomUUID()}`)
      .send({ bookingId: booking1Id });
    const payment1 = order1Res.body.data as {
      id: string;
      providerOrderId: string;
      providerPaymentId: string;
    };
    createdPaymentIds.push(payment1.id);

    // 1. Forged signature is rejected before touching DB
    const forgedPayload = JSON.stringify({
      providerEventId: `evt-forged-${crypto.randomUUID()}`,
      eventType: 'payment.succeeded',
      providerOrderId: payment1.providerOrderId,
      providerPaymentId: payment1.providerPaymentId,
      amountMinor: 8500,
      currency: 'USD',
    });
    const forgedRes = await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-Payment-Signature', 't=1700000000,v1=deadbeef')
      .send(forgedPayload);
    expect(forgedRes.status).toBe(401);

    // 2. Amount mismatch is rejected (400)
    const badAmountEventId = `evt-badamt-${crypto.randomUUID()}`;
    createdProviderEventIds.push(badAmountEventId);
    const badAmountBody = JSON.stringify({
      providerEventId: badAmountEventId,
      eventType: 'payment.succeeded',
      providerOrderId: payment1.providerOrderId,
      providerPaymentId: payment1.providerPaymentId,
      amountMinor: 100,
      currency: 'USD',
    });
    const badAmountRes = await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-Payment-Signature', sandbox.signWebhookPayload(badAmountBody))
      .send(badAmountBody);
    expect(badAmountRes.status).toBe(400);

    // 3. Valid signed payment.succeeded webhook confirms booking & transitions seat HELD -> BOOKED
    const successEventId = `evt-succ-${crypto.randomUUID()}`;
    createdProviderEventIds.push(successEventId);
    const successBody = JSON.stringify({
      providerEventId: successEventId,
      eventType: 'payment.succeeded',
      providerOrderId: payment1.providerOrderId,
      providerPaymentId: payment1.providerPaymentId,
      amountMinor: 8500,
      currency: 'USD',
    });
    const successRes = await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-Payment-Signature', sandbox.signWebhookPayload(successBody))
      .send(successBody);

    expect(successRes.status).toBe(200);
    expect(successRes.body.data).toMatchObject({
      received: true,
      deduplicated: false,
      outcome: 'CONFIRMED',
      paymentId: payment1.id,
      bookingId: booking1Id,
    });

    const confirmedBooking = await prisma.booking.findUniqueOrThrow({ where: { id: booking1Id } });
    expect(confirmedBooking.status).toBe(BookingStatus.CONFIRMED);
    expect(confirmedBooking.confirmedAt).not.toBeNull();

    const bookedSeat = await prisma.eventSeat.findUniqueOrThrow({ where: { id: seat1Id } });
    expect(bookedSeat.status).toBe(SeatStatus.BOOKED);
    expect(bookedSeat.holdExpiresAt).toBeNull();

    // 4. Duplicate delivery of same webhook event is cleanly deduplicated
    const dupRes = await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-Payment-Signature', sandbox.signWebhookPayload(successBody))
      .send(successBody);
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.data).toMatchObject({
      received: true,
      deduplicated: true,
      outcome: 'DUPLICATE_IGNORED',
    });

    // 5. Failed payment webhook marks payment FAILED while booking remains PENDING_PAYMENT
    const order2Res = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `wh-ord-2-${crypto.randomUUID()}`)
      .send({ bookingId: booking2Id });
    const payment2 = order2Res.body.data as {
      id: string;
      providerOrderId: string;
      providerPaymentId: string;
    };
    createdPaymentIds.push(payment2.id);

    const failEventId = `evt-fail-${crypto.randomUUID()}`;
    createdProviderEventIds.push(failEventId);
    const failBody = JSON.stringify({
      providerEventId: failEventId,
      eventType: 'payment.failed',
      providerOrderId: payment2.providerOrderId,
      providerPaymentId: payment2.providerPaymentId,
      amountMinor: 8500,
      currency: 'USD',
      failureReason: 'Card declined by issuer',
    });
    const failRes = await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-Payment-Signature', sandbox.signWebhookPayload(failBody))
      .send(failBody);

    expect(failRes.status).toBe(200);
    expect(failRes.body.data.outcome).toBe('FAILED');

    const booking2After = await prisma.booking.findUniqueOrThrow({ where: { id: booking2Id } });
    const seat2After = await prisma.eventSeat.findUniqueOrThrow({ where: { id: seat2Id } });
    expect(booking2After.status).toBe(BookingStatus.PENDING_PAYMENT);
    expect(seat2After.status).toBe(SeatStatus.HELD);
  });

  it('recovers late payment after expiry when seats remain AVAILABLE', async () => {
    const sandbox = new SandboxPaymentProvider({
      webhookSecret: testEnv.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: testEnv.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    });
    const { app, customer, seat1Id, booking1Id } = await setupPendingBooking(sandbox);

    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `late-rec-${crypto.randomUUID()}`)
      .send({ bookingId: booking1Id });
    const payment = orderRes.body.data as {
      id: string;
      providerOrderId: string;
      providerPaymentId: string;
    };
    createdPaymentIds.push(payment.id);

    // Simulate expiry cleanup running before webhook arrives
    await prisma.booking.update({
      where: { id: booking1Id },
      data: { status: PrismaBookingStatus.EXPIRED },
    });
    await prisma.eventSeat.update({
      where: { id: seat1Id },
      data: { status: PrismaSeatStatus.AVAILABLE, heldByBookingId: null, holdExpiresAt: null },
    });

    const eventId = `evt-laterec-${crypto.randomUUID()}`;
    createdProviderEventIds.push(eventId);
    const body = JSON.stringify({
      providerEventId: eventId,
      eventType: 'payment.succeeded',
      providerOrderId: payment.providerOrderId,
      providerPaymentId: payment.providerPaymentId,
      amountMinor: 8500,
      currency: 'USD',
    });

    const whRes = await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-Payment-Signature', sandbox.signWebhookPayload(body))
      .send(body);

    expect(whRes.status).toBe(200);
    expect(whRes.body.data.outcome).toBe('LATE_PAYMENT_RECOVERED');

    const bookingAfter = await prisma.booking.findUniqueOrThrow({ where: { id: booking1Id } });
    const seatAfter = await prisma.eventSeat.findUniqueOrThrow({ where: { id: seat1Id } });
    expect(bookingAfter.status).toBe(BookingStatus.CONFIRMED);
    expect(seatAfter.status).toBe(SeatStatus.BOOKED);
    expect(seatAfter.heldByBookingId).toBe(booking1Id);

    const audit = await prisma.auditLog.findFirst({
      where: { targetId: booking1Id, action: 'LATE_PAYMENT_RECOVERED' },
    });
    expect(audit).not.toBeNull();
  });

  it('auto-refunds late payment after expiry when another customer already holds the seat', async () => {
    const sandbox = new SandboxPaymentProvider({
      webhookSecret: testEnv.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: testEnv.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    });
    const { app, customer, eventId, seat1Id, booking1Id } = await setupPendingBooking(sandbox);
    const customer2 = await createAccountWithRole(PrismaUserRole.CUSTOMER, app);

    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `late-ref-${crypto.randomUUID()}`)
      .send({ bookingId: booking1Id });
    const payment = orderRes.body.data as {
      id: string;
      providerOrderId: string;
      providerPaymentId: string;
    };
    createdPaymentIds.push(payment.id);

    // Expire booking1 and let customer2 reserve seat1 cleanly
    await prisma.booking.update({
      where: { id: booking1Id },
      data: { status: PrismaBookingStatus.EXPIRED },
    });
    await prisma.eventSeat.update({
      where: { id: seat1Id },
      data: { status: PrismaSeatStatus.AVAILABLE, heldByBookingId: null, holdExpiresAt: null },
    });

    const book2Res = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer2.token}`)
      .set('Idempotency-Key', `cust2-hold-${crypto.randomUUID()}`)
      .send({ eventId, seatIds: [seat1Id] });
    expect(book2Res.status).toBe(201);
    const customer2BookingId = book2Res.body.data.id as string;
    createdBookingIds.push(customer2BookingId);

    // Late webhook arrives for expired booking1
    const whEventId = `evt-lateref-${crypto.randomUUID()}`;
    createdProviderEventIds.push(whEventId);
    const body = JSON.stringify({
      providerEventId: whEventId,
      eventType: 'payment.succeeded',
      providerOrderId: payment.providerOrderId,
      providerPaymentId: payment.providerPaymentId,
      amountMinor: 8500,
      currency: 'USD',
    });

    const whRes = await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-Payment-Signature', sandbox.signWebhookPayload(body))
      .send(body);

    expect(whRes.status).toBe(200);
    expect(whRes.body.data.outcome).toBe('LATE_PAYMENT_AUTO_REFUNDED');

    // Seat MUST remain held by customer2 (no double booking)
    const seatAfter = await prisma.eventSeat.findUniqueOrThrow({ where: { id: seat1Id } });
    expect(seatAfter.status).toBe(SeatStatus.HELD);
    expect(seatAfter.heldByBookingId).toBe(customer2BookingId);

    // Payment MUST be REFUNDED and audited
    const paymentAfter = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(paymentAfter.status).toBe(PaymentStatus.REFUNDED);
    expect(paymentAfter.refundedMinor).toBe(8500);
    expect(paymentAfter.providerRefundId).toMatch(/^sb_ref_/);

    const audit = await prisma.auditLog.findFirst({
      where: { targetId: payment.id, action: 'LATE_PAYMENT_AUTO_REFUNDED' },
    });
    expect(audit).not.toBeNull();
  });

  it('processes manual auditable refund, releases BOOKED seat, and prevents double refunds', async () => {
    const sandbox = new SandboxPaymentProvider({
      webhookSecret: testEnv.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: testEnv.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    });
    const { app, customer, seat1Id, booking1Id } = await setupPendingBooking(sandbox);

    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `man-ref-${crypto.randomUUID()}`)
      .send({ bookingId: booking1Id });
    const payment = orderRes.body.data as {
      id: string;
      providerOrderId: string;
      providerPaymentId: string;
    };
    createdPaymentIds.push(payment.id);

    const whEventId = `evt-manref-${crypto.randomUUID()}`;
    createdProviderEventIds.push(whEventId);
    const body = JSON.stringify({
      providerEventId: whEventId,
      eventType: 'payment.succeeded',
      providerOrderId: payment.providerOrderId,
      providerPaymentId: payment.providerPaymentId,
      amountMinor: 8500,
      currency: 'USD',
    });
    await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-Payment-Signature', sandbox.signWebhookPayload(body))
      .send(body);

    const refundRes = await request(app)
      .post(`/api/v1/payments/${payment.id}/refund`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ reason: 'Schedule conflict — requesting full refund' });

    expect(refundRes.status).toBe(200);
    expect(refundRes.body.data.status).toBe(PaymentStatus.REFUNDED);
    expect(refundRes.body.data.refundedMinor).toBe(8500);

    const bookingAfter = await prisma.booking.findUniqueOrThrow({ where: { id: booking1Id } });
    const seatAfter = await prisma.eventSeat.findUniqueOrThrow({ where: { id: seat1Id } });
    expect(bookingAfter.status).toBe(BookingStatus.CANCELLED);
    expect(seatAfter.status).toBe(SeatStatus.AVAILABLE);
    expect(seatAfter.heldByBookingId).toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { targetId: payment.id, action: 'PAYMENT_REFUNDED' },
    });
    expect(audit).not.toBeNull();

    // Double refund attempt rejected with 409
    const dupRefundRes = await request(app)
      .post(`/api/v1/payments/${payment.id}/refund`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ reason: 'Duplicate refund attempt' });
    expect(dupRefundRes.status).toBe(409);
  });

  it('triggers server-signed sandbox completion in non-production and blocks it in production mode', async () => {
    const { app, customer, seat1Id, booking1Id } = await setupPendingBooking();

    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `sb-sim-${crypto.randomUUID()}`)
      .send({ bookingId: booking1Id });
    const paymentId = orderRes.body.data.id as string;
    createdPaymentIds.push(paymentId);

    // Production app blocks sandbox-complete endpoint cleanly (403)
    const prodApp = createApp({ env: { ...testEnv, NODE_ENV: 'production' }, prisma });
    const blockedProdRes = await request(prodApp)
      .post(`/api/v1/payments/${paymentId}/sandbox-complete`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ outcome: 'SUCCEEDED' });
    expect(blockedProdRes.status).toBe(403);

    // Non-production test app completes booking cleanly via real signed webhook flow
    const simRes = await request(app)
      .post(`/api/v1/payments/${paymentId}/sandbox-complete`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ outcome: 'SUCCEEDED' });

    expect(simRes.status).toBe(200);
    expect(simRes.body.data.outcome).toBe('CONFIRMED');
    if (typeof simRes.body.data.providerEventId === 'string') {
      createdProviderEventIds.push(simRes.body.data.providerEventId as string);
    }

    const seatAfter = await prisma.eventSeat.findUniqueOrThrow({ where: { id: seat1Id } });
    expect(seatAfter.status).toBe(SeatStatus.BOOKED);
  });

  it('enforces multi-organizer data separation and accurate revenue/refund calculations', async () => {
    const app = createApp({ env: testEnv, prisma });
    const [orgA, orgB, cust1, cust2, cust3] = await Promise.all([
      createAccountWithRole(PrismaUserRole.ORGANIZER, app),
      createAccountWithRole(PrismaUserRole.ORGANIZER, app),
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
      createAccountWithRole(PrismaUserRole.CUSTOMER, app),
    ]);

    // Organizer A creates Venue A + Event A
    const venueARes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        name: 'Org A Arena',
        city: 'Mumbai',
        address: '100 Marine Drive',
        totalCapacity: 50,
      });
    const venueAId = venueARes.body.data.id as string;
    createdVenueIds.push(venueAId);

    await request(app)
      .post(`/api/v1/venues/${venueAId}/seats`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        seats: [
          { section: 'VIP', rowLabel: 'A', seatNumber: '1', seatCategory: 'VIP' },
          { section: 'VIP', rowLabel: 'A', seatNumber: '2', seatCategory: 'VIP' },
          { section: 'VIP', rowLabel: 'A', seatNumber: '3', seatCategory: 'VIP' },
        ],
      });

    const evtARes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        venueId: venueAId,
        title: 'Alpha Symphony Night',
        description: 'Organizer A exclusive music concert.',
        category: 'Concert',
        startsAt: futureIso(48),
        endsAt: futureIso(50),
      });
    const eventAId = evtARes.body.data.id as string;
    createdEventIds.push(eventAId);

    await request(app)
      .post(`/api/v1/events/${eventAId}/publish`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ defaultPriceMinor: 10000, currency: 'USD' });

    // Organizer B creates Venue B + Event B
    const venueBRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${orgB.token}`)
      .send({
        name: 'Org B Theater',
        city: 'Delhi',
        address: '200 Connaught Place',
        totalCapacity: 30,
      });
    const venueBId = venueBRes.body.data.id as string;
    createdVenueIds.push(venueBId);

    await request(app)
      .post(`/api/v1/venues/${venueBId}/seats`)
      .set('Authorization', `Bearer ${orgB.token}`)
      .send({
        seats: [
          { section: 'Main', rowLabel: 'B', seatNumber: '1', seatCategory: 'STANDARD' },
          { section: 'Main', rowLabel: 'B', seatNumber: '2', seatCategory: 'STANDARD' },
        ],
      });

    const evtBRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${orgB.token}`)
      .send({
        venueId: venueBId,
        title: 'Beta Comedy Special',
        description: 'Organizer B exclusive comedy show.',
        category: 'Comedy',
        startsAt: futureIso(72),
        endsAt: futureIso(74),
      });
    const eventBId = evtBRes.body.data.id as string;
    createdEventIds.push(eventBId);

    await request(app)
      .post(`/api/v1/events/${eventBId}/publish`)
      .set('Authorization', `Bearer ${orgB.token}`)
      .send({ defaultPriceMinor: 5000, currency: 'USD' });

    const [seatsARes, seatsBRes] = await Promise.all([
      request(app).get(`/api/v1/events/${eventAId}/seats`),
      request(app).get(`/api/v1/events/${eventBId}/seats`),
    ]);
    const seatsA = seatsARes.body.data.seats as Array<{ id: string }>;
    const seatsB = seatsBRes.body.data.seats as Array<{ id: string }>;

    // Bookings for Event A: 1 succeeded, 1 succeeded -> refunded, 1 pending
    const [bA1Res, bA2Res, bA3Res, bB1Res] = await Promise.all([
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${cust1.token}`)
        .set('Idempotency-Key', `sep-ba1-${crypto.randomUUID()}`)
        .send({ eventId: eventAId, seatIds: [seatsA[0]!.id] }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${cust2.token}`)
        .set('Idempotency-Key', `sep-ba2-${crypto.randomUUID()}`)
        .send({ eventId: eventAId, seatIds: [seatsA[1]!.id] }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${cust3.token}`)
        .set('Idempotency-Key', `sep-ba3-${crypto.randomUUID()}`)
        .send({ eventId: eventAId, seatIds: [seatsA[2]!.id] }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${cust1.token}`)
        .set('Idempotency-Key', `sep-bb1-${crypto.randomUUID()}`)
        .send({ eventId: eventBId, seatIds: [seatsB[0]!.id] }),
    ]);

    const bA1Id = bA1Res.body.data.id as string;
    const bA2Id = bA2Res.body.data.id as string;
    const bA3Id = bA3Res.body.data.id as string;
    const bB1Id = bB1Res.body.data.id as string;
    createdBookingIds.push(bA1Id, bA2Id, bA3Id, bB1Id);

    const [pA1Res, pA2Res, pA3Res, pB1Res] = await Promise.all([
      request(app)
        .post('/api/v1/payments/orders')
        .set('Authorization', `Bearer ${cust1.token}`)
        .set('Idempotency-Key', `sep-pa1-${crypto.randomUUID()}`)
        .send({ bookingId: bA1Id }),
      request(app)
        .post('/api/v1/payments/orders')
        .set('Authorization', `Bearer ${cust2.token}`)
        .set('Idempotency-Key', `sep-pa2-${crypto.randomUUID()}`)
        .send({ bookingId: bA2Id }),
      request(app)
        .post('/api/v1/payments/orders')
        .set('Authorization', `Bearer ${cust3.token}`)
        .set('Idempotency-Key', `sep-pa3-${crypto.randomUUID()}`)
        .send({ bookingId: bA3Id }),
      request(app)
        .post('/api/v1/payments/orders')
        .set('Authorization', `Bearer ${cust1.token}`)
        .set('Idempotency-Key', `sep-pb1-${crypto.randomUUID()}`)
        .send({ bookingId: bB1Id }),
    ]);

    const pA1Id = pA1Res.body.data.id as string;
    const pA2Id = pA2Res.body.data.id as string;
    const pA3Id = pA3Res.body.data.id as string;
    const pB1Id = pB1Res.body.data.id as string;

    // Complete pA1, pA2, pB1; leave pA3 PENDING
    const [simA1, simA2, simB1] = await Promise.all([
      request(app)
        .post(`/api/v1/payments/${pA1Id}/sandbox-complete`)
        .set('Authorization', `Bearer ${cust1.token}`)
        .send({ outcome: 'SUCCEEDED' }),
      request(app)
        .post(`/api/v1/payments/${pA2Id}/sandbox-complete`)
        .set('Authorization', `Bearer ${cust2.token}`)
        .send({ outcome: 'SUCCEEDED' }),
      request(app)
        .post(`/api/v1/payments/${pB1Id}/sandbox-complete`)
        .set('Authorization', `Bearer ${cust1.token}`)
        .send({ outcome: 'SUCCEEDED' }),
    ]);
    for (const r of [simA1, simA2, simB1]) {
      expect(r.status).toBe(200);
      if (typeof r.body.data.providerEventId === 'string') {
        createdProviderEventIds.push(r.body.data.providerEventId as string);
      }
    }

    // Refund pA2
    const refundA2 = await request(app)
      .post(`/api/v1/payments/${pA2Id}/refund`)
      .set('Authorization', `Bearer ${cust2.token}`)
      .send({ reason: 'Customer unable to attend' });
    expect(refundA2.status).toBe(200);
    expect(refundA2.body.data.status).toBe('REFUNDED');

    // 1. My Events isolation & search
    const [mineA, mineB, crossManage] = await Promise.all([
      request(app).get('/api/v1/events/mine?q=Alpha').set('Authorization', `Bearer ${orgA.token}`),
      request(app).get('/api/v1/events/mine').set('Authorization', `Bearer ${orgB.token}`),
      request(app)
        .get(`/api/v1/events/manage/${eventAId}`)
        .set('Authorization', `Bearer ${orgB.token}`),
    ]);
    expect(mineA.status).toBe(200);
    expect(mineA.body.data.map((e: { id: string }) => e.id)).toEqual([eventAId]);
    expect(mineB.status).toBe(200);
    expect(mineB.body.data.map((e: { id: string }) => e.id)).toEqual([eventBId]);
    expect(crossManage.status).toBe(403);

    // 2. Organizer A revenue overview accuracy
    const revA = await request(app)
      .get('/api/v1/payments/organizer/overview')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(revA.status).toBe(200);
    expect(revA.body.data.summary).toMatchObject({
      totalRevenueMinor: 20000,
      totalSuccessfulPayments: 2,
      totalTicketsSold: 1,
      totalRefundsMinor: 10000,
      netRevenueMinor: 10000,
      refundPendingCount: 0,
      refundFailedCount: 0,
    });
    expect(revA.body.data.events).toHaveLength(1);
    expect(revA.body.data.events[0].eventId).toBe(eventAId);

    // 3. Organizer B revenue overview & cross-event rejection
    const [revB, revBForbidden, recBForbidden, custForbidden] = await Promise.all([
      request(app)
        .get('/api/v1/payments/organizer/overview')
        .set('Authorization', `Bearer ${orgB.token}`),
      request(app)
        .get(`/api/v1/payments/organizer/overview?eventId=${eventAId}`)
        .set('Authorization', `Bearer ${orgB.token}`),
      request(app)
        .get(`/api/v1/payments/organizer/records?eventId=${eventAId}`)
        .set('Authorization', `Bearer ${orgB.token}`),
      request(app)
        .get('/api/v1/payments/organizer/overview')
        .set('Authorization', `Bearer ${cust1.token}`),
    ]);
    expect(revB.status).toBe(200);
    expect(revB.body.data.summary).toMatchObject({
      totalRevenueMinor: 5000,
      totalSuccessfulPayments: 1,
      totalTicketsSold: 1,
      totalRefundsMinor: 0,
      netRevenueMinor: 5000,
    });
    expect(revB.body.data.events.map((e: { eventId: string }) => e.eventId)).toEqual([eventBId]);
    expect(revBForbidden.status).toBe(403);
    expect(recBForbidden.status).toBe(403);
    expect(custForbidden.status).toBe(403);

    // 4. Organizer A payment & refund records scoped strictly to Event A
    const [allRecA, refundRecA] = await Promise.all([
      request(app)
        .get('/api/v1/payments/organizer/records')
        .set('Authorization', `Bearer ${orgA.token}`),
      request(app)
        .get('/api/v1/payments/organizer/records?refundOnly=true')
        .set('Authorization', `Bearer ${orgA.token}`),
    ]);
    expect(allRecA.status).toBe(200);
    expect(allRecA.body.data.map((r: { id: string }) => r.id).sort()).toEqual(
      [pA1Id, pA2Id, pA3Id].sort(),
    );
    expect(refundRecA.status).toBe(200);
    expect(refundRecA.body.data.map((r: { id: string }) => r.id)).toEqual([pA2Id]);
  });
});
