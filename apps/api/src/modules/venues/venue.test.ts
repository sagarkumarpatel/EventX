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

describe('Venues & Seating Layout integration (PostgreSQL)', () => {
  let prisma: PrismaClient;
  const createdUserIds: string[] = [];
  const createdVenueIds: string[] = [];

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
    const email = `venue-${role.toLowerCase()}-${crypto.randomUUID()}@eventx.test`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: 'Password123',
        fullName: `Test ${role}`,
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

  beforeAll(() => {
    prisma = createPrismaClient(testEnv.DATABASE_URL);
  });

  afterAll(async () => {
    if (createdVenueIds.length > 0) {
      await prisma.venue.deleteMany({ where: { id: { in: createdVenueIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('forbids CUSTOMER from creating venues or adding seats', async () => {
    const app = createApp({ env: testEnv, prisma });
    const customer = await createAccountWithRole(PrismaUserRole.CUSTOMER);

    const res = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        name: 'Denied Arena',
        city: 'Mumbai',
        address: '100 Main Street, Mumbai',
        totalCapacity: 500,
      });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('allows ORGANIZER to create/update own venue and add seats, while blocking other organizers', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org1 = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const org2 = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const admin = await createAccountWithRole(PrismaUserRole.ADMIN);

    const createRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org1.token}`)
      .send({
        name: 'Starlight Amphitheater',
        city: 'Bengaluru',
        address: '42 MG Road, Bengaluru',
        totalCapacity: 4,
      });

    expect(createRes.status).toBe(201);
    const venueId = createRes.body.data.id as string;
    createdVenueIds.push(venueId);

    // Second organizer cannot update or add seats
    const forbiddenUpdate = await request(app)
      .patch(`/api/v1/venues/${venueId}`)
      .set('Authorization', `Bearer ${org2.token}`)
      .send({ name: 'Hijacked Arena' });
    expect(forbiddenUpdate.status).toBe(403);

    const forbiddenSeats = await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org2.token}`)
      .send({
        seats: [{ section: 'A', rowLabel: '1', seatNumber: '1', seatCategory: 'VIP' }],
      });
    expect(forbiddenSeats.status).toBe(403);

    // Owner organizer adds seats
    const seatsRes = await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({
        seats: [
          { section: 'A', rowLabel: '1', seatNumber: '1', seatCategory: 'VIP' },
          { section: 'A', rowLabel: '1', seatNumber: '2', seatCategory: 'VIP' },
        ],
      });
    expect(seatsRes.status).toBe(201);
    expect(seatsRes.body.data.addedCount).toBe(2);

    // Admin cannot manage organizer venues (strict BookMyShow role separation)
    const adminUpdate = await request(app)
      .patch(`/api/v1/venues/${venueId}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ totalCapacity: 3 });
    expect(adminUpdate.status).toBe(403);

    // Owner organizer updates venue capacity
    const orgUpdate = await request(app)
      .patch(`/api/v1/venues/${venueId}`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({ totalCapacity: 3 });
    expect(orgUpdate.status).toBe(200);
    expect(orgUpdate.body.data.totalCapacity).toBe(3);

    // Cannot reduce capacity below existing seats (2)
    const invalidCapacity = await request(app)
      .patch(`/api/v1/venues/${venueId}`)
      .set('Authorization', `Bearer ${org1.token}`)
      .send({ totalCapacity: 1 });
    expect(invalidCapacity.status).toBe(400);

    // Organizer /mine lists own venue
    const mineRes = await request(app)
      .get('/api/v1/venues/mine')
      .set('Authorization', `Bearer ${org1.token}`);
    expect(mineRes.status).toBe(200);
    expect(mineRes.body.data.some((v: { id: string }) => v.id === venueId)).toBe(true);

    // Public detail returns seats
    const detailRes = await request(app).get(`/api/v1/venues/${venueId}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.seatCount).toBe(2);
    expect(detailRes.body.data.seats).toHaveLength(2);
  });

  it('rejects duplicate physical seats (intra-batch and DB unique constraint) and capacity overflow', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org = await createAccountWithRole(PrismaUserRole.ORGANIZER);

    const createRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        name: 'Constraint Hall',
        city: 'Pune',
        address: '12 FC Road, Pune',
        totalCapacity: 2,
      });
    const venueId = createRes.body.data.id as string;
    createdVenueIds.push(venueId);

    // Intra-batch duplicate
    const batchDup = await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        seats: [
          { section: 'B', rowLabel: '1', seatNumber: '1', seatCategory: 'STANDARD' },
          { section: 'B', rowLabel: '1', seatNumber: '1', seatCategory: 'STANDARD' },
        ],
      });
    expect(batchDup.status).toBe(409);

    // Valid seat insert
    const okSeats = await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        seats: [{ section: 'B', rowLabel: '1', seatNumber: '1', seatCategory: 'STANDARD' }],
      });
    expect(okSeats.status).toBe(201);

    // DB unique constraint duplicate across requests
    const dbDup = await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        seats: [{ section: 'B', rowLabel: '1', seatNumber: '1', seatCategory: 'STANDARD' }],
      });
    expect(dbDup.status).toBe(409);
    expect(dbDup.body.error.code).toBe('CONFLICT');

    // Capacity overflow (current=1, totalCapacity=2, trying to add 2)
    const overflow = await request(app)
      .post(`/api/v1/venues/${venueId}/seats`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({
        seats: [
          { section: 'B', rowLabel: '1', seatNumber: '2', seatCategory: 'STANDARD' },
          { section: 'B', rowLabel: '1', seatNumber: '3', seatCategory: 'STANDARD' },
        ],
      });
    expect(overflow.status).toBe(400);
  });

  it('deletes an unused venue for its owner, blocks non-owners (403), and blocks deletion when events exist (409)', async () => {
    const app = createApp({ env: testEnv, prisma });
    const org1 = await createAccountWithRole(PrismaUserRole.ORGANIZER);
    const org2 = await createAccountWithRole(PrismaUserRole.ORGANIZER);

    const createRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org1.token}`)
      .send({
        name: 'Deletable Arena',
        city: 'Kochi',
        address: '1 Marine Drive',
        totalCapacity: 50,
      });
    expect(createRes.status).toBe(201);
    const unusedVenueId = createRes.body.data.id as string;
    createdVenueIds.push(unusedVenueId);

    // Other organizer cannot see it in /mine or delete it
    const org2Mine = await request(app)
      .get('/api/v1/venues/mine')
      .set('Authorization', `Bearer ${org2.token}`);
    expect(org2Mine.status).toBe(200);
    expect(org2Mine.body.data.some((v: { id: string }) => v.id === unusedVenueId)).toBe(false);

    const org2Delete = await request(app)
      .delete(`/api/v1/venues/${unusedVenueId}`)
      .set('Authorization', `Bearer ${org2.token}`);
    expect(org2Delete.status).toBe(403);

    // Owner deletes unused venue cleanly
    const org1Delete = await request(app)
      .delete(`/api/v1/venues/${unusedVenueId}`)
      .set('Authorization', `Bearer ${org1.token}`);
    expect(org1Delete.status).toBe(200);
    expect(org1Delete.body.data.deletedId).toBe(unusedVenueId);

    // Create a second venue with an event attached -> deletion must be blocked (409)
    const usedRes = await request(app)
      .post('/api/v1/venues')
      .set('Authorization', `Bearer ${org1.token}`)
      .send({
        name: 'Used Arena',
        city: 'Kochi',
        address: '2 Marine Drive',
        totalCapacity: 50,
      });
    const usedVenueId = usedRes.body.data.id as string;
    createdVenueIds.push(usedVenueId);

    const startsAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 27 * 3600 * 1000).toISOString();
    const evt = await prisma.event.create({
      data: {
        organizerId: org1.userId,
        venueId: usedVenueId,
        title: 'Linked Event',
        slug: `linked-event-${Date.now()}`,
        description: 'Event linked to venue for deletion guard test.',
        category: 'Concert',
        startsAt: new Date(startsAt),
        endsAt: new Date(endsAt),
      },
    });

    const blockedDelete = await request(app)
      .delete(`/api/v1/venues/${usedVenueId}`)
      .set('Authorization', `Bearer ${org1.token}`);
    expect(blockedDelete.status).toBe(409);

    await prisma.event.delete({ where: { id: evt.id } });
  });
});
