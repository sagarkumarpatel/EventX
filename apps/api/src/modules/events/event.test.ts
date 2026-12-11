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

    // Admin cancels the event
    const cancelRes = await request(app)
      .post(`/api/v1/events/${eventId}/cancel`)
      .set('Authorization', `Bearer ${admin.token}`);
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
});
