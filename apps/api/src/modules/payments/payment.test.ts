import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PaymentStatus } from '@eventx/shared-types';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { AppEnv } from '../../config/env';
import { UserRole as PrismaUserRole, type PrismaClient } from '../../generated/prisma';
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

    return { app, provider, customer, booking1Id, booking2Id };
  }

  beforeAll(() => {
    prisma = createPrismaClient(testEnv.DATABASE_URL);
  });

  afterAll(async () => {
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
});
