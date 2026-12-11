import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { AppEnv } from './config/env';
import {
  BookingStatus as PrismaBookingStatus,
  OutboxStatus as PrismaOutboxStatus,
  PaymentStatus as PrismaPaymentStatus,
  SeatStatus as PrismaSeatStatus,
  UserRole as PrismaUserRole,
  type PrismaClient,
} from './generated/prisma';
import { createPrismaClient } from './infrastructure/prisma';
import { BookingExpiryWorker } from './modules/bookings/booking-expiry.worker';
import { BookingRepository } from './modules/bookings/booking.repository';
import { OutboxRelayWorker } from './modules/notifications/outbox-relay.worker';
import { OutboxRepository } from './modules/notifications/outbox.repository';
import type { PaymentProviderAdapter } from './modules/payments/payment-provider.interface';
import { SandboxPaymentProvider } from './modules/payments/sandbox-payment.provider';

function resolveTestConfig(overrides: Partial<AppEnv> = {}): AppEnv {
  const rootEnv = path.resolve(__dirname, '../../../.env');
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
    INSTANCE_ID: 'api-reliability-test',
    TRUST_PROXY: 1,
    DB_CONNECTION_LIMIT: 15,
    DB_POOL_TIMEOUT_SECONDS: 10,
    EXTERNAL_CALL_TIMEOUT_MS: 120,
    CIRCUIT_BREAKER_FAILURE_THRESHOLD: 2,
    CIRCUIT_BREAKER_RESET_MS: 5_000,
    ...overrides,
  };
}

describe('Cross-Module Failure-Injection & Reliability Suite', () => {
  const baseEnv = resolveTestConfig();
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdVenueIds: string[] = [];
  const createdEventIds: string[] = [];
  const createdBookingIds: string[] = [];
  const createdPaymentIds: string[] = [];
  const createdProviderEventIds: string[] = [];
  const createdOutboxIds: string[] = [];

  beforeAll(() => {
    prisma = createPrismaClient(baseEnv.DATABASE_URL);
  });

  afterAll(async () => {
    if (createdProviderEventIds.length > 0) {
      await prisma.webhookEvent.deleteMany({
        where: { providerEventId: { in: createdProviderEventIds } },
      });
    }
    if (createdOutboxIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { id: { in: createdOutboxIds } } });
    }
    if (createdBookingIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: createdBookingIds } } });
      await prisma.payment.deleteMany({ where: { bookingId: { in: createdBookingIds } } });
    }
    if (createdPaymentIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: createdPaymentIds } } });
      await prisma.auditLog.deleteMany({ where: { targetId: { in: createdPaymentIds } } });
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
      await prisma.idempotencyKey.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.refreshToken.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }

    await prisma.$disconnect();
  });

  async function createAccountWithRole(
    role: PrismaUserRole,
    appOverride?: ReturnType<typeof createApp>,
  ) {
    const app = appOverride ?? createApp({ env: baseEnv, prisma });
    const email = `rel-${role.toLowerCase()}-${crypto.randomUUID()}@eventx.test`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: 'Password123',
        fullName: `Reliability ${role}`,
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

  async function seedPublishedEvent(seatCount = 2) {
    const org = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const app = createApp({ env: baseEnv, prisma });

    const venueRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        name: `Reliability Hall ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Mumbai',
        address: '100 Marine Drive',
        totalCapacity: seatCount + 5,
      });
    const venueId = venueRes.body.data.id as string;
    createdVenueIds.push(venueId);

    const seatsInput = Array.from({ length: seatCount }, (_, idx) => ({
      section: 'Main',
      rowLabel: 'A',
      seatNumber: String(idx + 1),
      seatCategory: 'STANDARD',
    }));

    await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ seats: seatsInput });

    const startsAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 51 * 60 * 60 * 1000).toISOString();

    const evtRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        venueId,
        title: `Reliability Live ${crypto.randomUUID().slice(0, 6)}`,
        category: 'Music',
        description: 'Cross-module reliability verification event.',
        startsAt,
        endsAt,
      });
    const eventId = evtRes.body.data.id as string;
    createdEventIds.push(eventId);

    await request(app)
      .post(`/api/v1/events/${eventId}/publish`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ defaultPriceMinor: 3500, currency: 'USD' });

    const eventSeats = await prisma.eventSeat.findMany({
      where: { eventId },
      orderBy: { id: 'asc' },
    });

    return { eventId, eventSeats, org };
  }

  it('Scenario 4 (Redis unavailable): fails open for rate limits, bypasses caches, and preserves atomic DB seat holds', async () => {
    const downRedis = {
      status: 'ready',
      eval: async () => {
        throw new Error('ECONNREFUSED Redis');
      },
      get: async () => {
        throw new Error('ECONNREFUSED Redis');
      },
      set: async () => {
        throw new Error('ECONNREFUSED Redis');
      },
      del: async () => {
        throw new Error('ECONNREFUSED Redis');
      },
      incr: async () => {
        throw new Error('ECONNREFUSED Redis');
      },
      decr: async () => {
        throw new Error('ECONNREFUSED Redis');
      },
      setex: async () => {
        throw new Error('ECONNREFUSED Redis');
      },
    };

    const app = createApp({ env: baseEnv, prisma, redis: downRedis });
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER, app);
    const admin = await createAccountWithRole(PrismaUserRole.ADMIN, app);
    const { eventId, eventSeats } = await seedPublishedEvent(1);

    const eventsRes = await request(app).get('/api/v1/events');
    expect(eventsRes.status).toBe(200);
    expect(eventsRes.headers['x-cache']).toBe('BYPASS');

    const analyticsRes = await request(app)
      .get('/api/v1/analytics/overview')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.headers['x-cache']).toBe('BYPASS');

    const bookingRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ eventId, seatIds: [eventSeats[0]!.id] });

    expect(bookingRes.status).toBe(201);
    createdBookingIds.push(bookingRes.body.data.id as string);
  });

  it('Scenario 5 (RabbitMQ unavailable): preserves outbox events during settlement and recovers on reconnect', async () => {
    const provider = new SandboxPaymentProvider({
      webhookSecret: baseEnv.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: baseEnv.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    });
    const app = createApp({ env: baseEnv, prisma, paymentProvider: provider });
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER, app);
    const { eventId, eventSeats } = await seedPublishedEvent(1);

    const bookingRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ eventId, seatIds: [eventSeats[0]!.id] });
    const bookingId = bookingRes.body.data.id as string;
    createdBookingIds.push(bookingId);

    const paymentRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ bookingId });
    expect(paymentRes.status).toBe(201);
    const payment = paymentRes.body.data;
    createdPaymentIds.push(payment.id as string);

    const providerEventId = `evt_rmq_down_${crypto.randomUUID()}`;
    createdProviderEventIds.push(providerEventId);
    const webhookPayload = JSON.stringify({
      providerEventId,
      eventType: 'payment.succeeded',
      providerOrderId: payment.providerOrderId,
      providerPaymentId: payment.providerPaymentId ?? `sb_pay_${crypto.randomUUID()}`,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
    });
    const sig = provider.signWebhookPayload(webhookPayload);

    // Webhook commits DB state & outbox_events regardless of RabbitMQ broker state
    const webhookRes = await request(app)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-Payment-Signature', sig)
      .send(webhookPayload);
    expect(webhookRes.status).toBe(200);

    const outboxRows = await prisma.outboxEvent.findMany({
      where: { aggregateId: { in: [bookingId, payment.id as string] } },
    });
    expect(outboxRows.length).toBeGreaterThanOrEqual(2);
    outboxRows.forEach((row) => createdOutboxIds.push(row.id));

    // Simulate RabbitMQ unavailable during relay sweep
    const outboxRepo = new OutboxRepository(prisma);
    const failingWorker = new OutboxRelayWorker(
      outboxRepo,
      {
        publishOutboxEvent: async () => {
          throw new Error('ECONNREFUSED RabbitMQ');
        },
      },
      { pollIntervalMs: 1_000, maxRetries: 3, baseRetryDelayMs: 50 },
    );

    const publishedWhileDown = await failingWorker.runOnce();
    expect(publishedWhileDown).toBe(0);

    // Reset nextRetryAt and verify recovery once RabbitMQ comes back online
    await prisma.outboxEvent.updateMany({
      where: { id: { in: outboxRows.map((r) => r.id) } },
      data: { nextRetryAt: new Date(Date.now() - 1000) },
    });

    const deliveredIds: string[] = [];
    const recoveredWorker = new OutboxRelayWorker(
      outboxRepo,
      {
        publishOutboxEvent: async (evt) => {
          deliveredIds.push(evt.id);
        },
      },
      { pollIntervalMs: 1_000, maxRetries: 3, baseRetryDelayMs: 50 },
    );

    const publishedAfterRecovery = await recoveredWorker.runOnce();
    expect(publishedAfterRecovery).toBeGreaterThanOrEqual(outboxRows.length);

    const afterOutbox = await prisma.outboxEvent.findMany({
      where: { id: { in: outboxRows.map((r) => r.id) } },
    });
    expect(afterOutbox.every((row) => row.status === PrismaOutboxStatus.PUBLISHED)).toBe(true);
    expect(deliveredIds.length).toBeGreaterThanOrEqual(outboxRows.length);
  });

  it('Scenario 6 & 8: handles payment gateway timeouts cleanly and protects seats when reservation expires during payment', async () => {
    // 1. Timeout & circuit isolation
    const gatewayTimers: NodeJS.Timeout[] = [];
    const slowGateway: PaymentProviderAdapter = {
      providerName: 'slow-sandbox',
      createOrder: async () =>
        new Promise((resolve) => {
          const timer = setTimeout(() => {
            resolve({
              providerOrderId: 'never-used',
              providerPaymentId: 'never-used-pay',
              status: 'PROCESSING',
              checkoutUrl: 'https://sandbox.invalid/checkout',
            });
          }, 300);
          timer.unref?.();
          gatewayTimers.push(timer);
        }),
      verifyWebhookSignature: () => {},
      parseWebhookEvent: () => {
        throw new Error('unused');
      },
      verifyPaymentWithProvider: async (providerOrderId, providerPaymentId) => ({
        providerOrderId,
        providerPaymentId: providerPaymentId ?? 'sb_pay',
        status: 'PENDING',
        amountMinor: 3500,
        currency: 'USD',
      }),
      refundPayment: async () => ({
        providerRefundId: 'rf_1',
        refundedMinor: 3500,
      }),
    };

    const timeoutEnv = resolveTestConfig({
      EXTERNAL_CALL_TIMEOUT_MS: 60,
      CIRCUIT_BREAKER_FAILURE_THRESHOLD: 2,
      CIRCUIT_BREAKER_RESET_MS: 10_000,
    });
    const timeoutApp = createApp({ env: timeoutEnv, prisma, paymentProvider: slowGateway });
    const customerA = await createAccountWithRole(PrismaUserRole.CUSTOMER, timeoutApp);
    const customerB = await createAccountWithRole(PrismaUserRole.CUSTOMER, timeoutApp);
    const { eventId, eventSeats } = await seedPublishedEvent(1);

    const bookingARes = await request(timeoutApp)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerA.token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ eventId, seatIds: [eventSeats[0]!.id] });
    const bookingAId = bookingARes.body.data.id as string;
    createdBookingIds.push(bookingAId);

    // Timeout trips gateway calls without releasing or corrupting held seat
    const timeoutOrder1 = await request(timeoutApp)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerA.token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ bookingId: bookingAId });
    expect(timeoutOrder1.status).toBeGreaterThanOrEqual(500);

    const timeoutOrder2 = await request(timeoutApp)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerA.token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ bookingId: bookingAId });
    expect(timeoutOrder2.status).toBe(503);
    gatewayTimers.forEach((t) => clearTimeout(t));

    // Seat remains cleanly HELD by bookingA until expiry
    const seatAfterTimeouts = await prisma.eventSeat.findUnique({
      where: { id: eventSeats[0]!.id },
    });
    expect(seatAfterTimeouts?.status).toBe(PrismaSeatStatus.HELD);
    expect(seatAfterTimeouts?.heldByBookingId).toBe(bookingAId);

    // 2. Reservation expiry during payment -> Customer B claims seat -> A's late webhook triggers auto-refund
    const sandbox = new SandboxPaymentProvider({
      webhookSecret: baseEnv.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: baseEnv.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    });
    const healthyApp = createApp({ env: baseEnv, prisma, paymentProvider: sandbox });

    const paymentARes = await request(healthyApp)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerA.token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ bookingId: bookingAId });
    expect(paymentARes.status).toBe(201);
    const paymentA = paymentARes.body.data;
    createdPaymentIds.push(paymentA.id as string);

    // Force hold expiration and run expiry worker while payment A is still PROCESSING
    await prisma.booking.update({
      where: { id: bookingAId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const expiryWorker = new BookingExpiryWorker(new BookingRepository(prisma), {
      sweepIntervalMs: 15_000,
    });
    const expiredCount = await expiryWorker.runOnce();
    expect(expiredCount).toBeGreaterThanOrEqual(1);

    // Customer B immediately reserves & holds the released seat
    const bookingBRes = await request(healthyApp)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerB.token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ eventId, seatIds: [eventSeats[0]!.id] });
    expect(bookingBRes.status).toBe(201);
    const bookingBId = bookingBRes.body.data.id as string;
    createdBookingIds.push(bookingBId);

    // Late webhook arrives for Customer A's expired reservation
    const lateEventId = `evt_late_${crypto.randomUUID()}`;
    createdProviderEventIds.push(lateEventId);
    const lateWebhookPayload = JSON.stringify({
      providerEventId: lateEventId,
      eventType: 'payment.succeeded',
      providerOrderId: paymentA.providerOrderId,
      providerPaymentId: paymentA.providerPaymentId ?? `sb_late_${crypto.randomUUID()}`,
      amountMinor: paymentA.amountMinor,
      currency: paymentA.currency,
    });
    const lateSig = sandbox.signWebhookPayload(lateWebhookPayload);
    const lateWebhookRes = await request(healthyApp)
      .post('/api/v1/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-Payment-Signature', lateSig)
      .send(lateWebhookPayload);
    expect(lateWebhookRes.status).toBe(200);

    // Booking A remains EXPIRED, payment A is auto-REFUNDED, and Customer B still holds the seat
    const updatedBookingA = await prisma.booking.findUnique({ where: { id: bookingAId } });
    const updatedPaymentA = await prisma.payment.findUnique({ where: { id: paymentA.id } });
    const currentSeat = await prisma.eventSeat.findUnique({ where: { id: eventSeats[0]!.id } });

    expect(updatedBookingA?.status).toBe(PrismaBookingStatus.EXPIRED);
    expect(updatedPaymentA?.status).toBe(PrismaPaymentStatus.REFUNDED);
    expect(currentSeat?.status).toBe(PrismaSeatStatus.HELD);
    expect(currentSeat?.heldByBookingId).toBe(bookingBId);
  });

  it('Scenario 10 (Database connection failure): reports degraded 503 readiness and redacts DB errors in production', async () => {
    const prodEnv = resolveTestConfig({ NODE_ENV: 'production' });
    const brokenPrisma = {
      event: {
        findMany: async () => {
          throw new Error("Can't reach database server at `postgres-primary:5433`");
        },
      },
    } as unknown as PrismaClient;

    const app = createApp({
      env: prodEnv,
      prisma: brokenPrisma,
      readinessProbes: {
        postgres: async () => 'down',
        redis: async () => 'up',
        rabbitmq: async () => 'up',
      },
    });

    const readyRes = await request(app).get('/ready');
    expect(readyRes.status).toBe(503);
    expect(readyRes.body.data.status).toBe('degraded');
    expect(readyRes.body.data.checks.postgres).toBe('down');

    const eventsErrRes = await request(app).get('/api/v1/events');
    expect(eventsErrRes.status).toBe(500);
    expect(eventsErrRes.body.success).toBe(false);
    expect(eventsErrRes.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(eventsErrRes.body.error.message).toBe('An unexpected error occurred');
    expect(JSON.stringify(eventsErrRes.body)).not.toContain('postgres-primary');
    expect(JSON.stringify(eventsErrRes.body)).not.toContain('5433');
  });
});
