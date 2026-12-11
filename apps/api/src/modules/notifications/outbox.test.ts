import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OutboxStatus } from '@eventx/shared-types';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EVENTX_EVENTS_EXCHANGE,
  NOTIFICATIONS_DLQ,
  NOTIFICATIONS_QUEUE,
  NOTIFICATIONS_RETRY_QUEUE,
  RabbitMqClient,
  type OutboxPublisher,
} from '../../infrastructure/rabbitmq';
import { createPrismaClient } from '../../infrastructure/prisma';
import { BookingRepository } from '../bookings/booking.repository';
import { BookingExpiryWorker } from '../bookings/booking-expiry.worker';
import { OutboxRelayWorker } from './outbox-relay.worker';
import { OutboxRepository } from './outbox.repository';
import { type PrismaClient, UserRole as PrismaUserRole } from '../../generated/prisma';

function resolveTestConfig() {
  const rootEnv = path.resolve(__dirname, '../../../../../.env');
  if (fs.existsSync(rootEnv)) {
    dotenv.config({ path: rootEnv });
  }
  return {
    databaseUrl:
      process.env.DATABASE_URL ??
      'postgresql://eventx:eventx_local_dev_pw@localhost:5433/eventx?schema=public',
    rabbitmqUrl: process.env.RABBITMQ_URL ?? 'amqp://eventx:eventx_local_dev_pw@localhost:5672',
  };
}

describe('Transactional Outbox & RabbitMQ Topology (PostgreSQL + RabbitMQ)', () => {
  let prisma: PrismaClient;
  let rabbit: RabbitMqClient;
  const createdUserIds: string[] = [];
  const createdVenueIds: string[] = [];
  const createdEventIds: string[] = [];
  const createdBookingIds: string[] = [];
  const createdOutboxIds: string[] = [];

  const cfg = resolveTestConfig();

  beforeAll(() => {
    prisma = createPrismaClient(cfg.databaseUrl);
    rabbit = new RabbitMqClient({ url: cfg.rabbitmqUrl, retryDelayMs: 500 });
  });

  afterAll(async () => {
    // Purge only messages generated during this outbox relay test before closing AMQP
    try {
      const ch = await rabbit.ensureChannel();
      await ch.purgeQueue(NOTIFICATIONS_QUEUE);
      await ch.purgeQueue(NOTIFICATIONS_RETRY_QUEUE);
      await ch.purgeQueue(NOTIFICATIONS_DLQ);
    } catch {
      // Ignore broker cleanup if RabbitMQ unreachable
    }
    await rabbit.close();

    if (createdOutboxIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { id: { in: createdOutboxIds } } });
    }
    if (createdBookingIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: createdBookingIds } } });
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

  it('asserts durable RabbitMQ topology, emits booking.expired outbox rows, and relays to RabbitMQ', async () => {
    // 1. Seed expired booking directly to test BookingRepository outbox emission + live RabbitMQ relay
    const org = await prisma.user.create({
      data: {
        email: `outbox-org-${crypto.randomUUID()}@eventx.test`,
        passwordHash: 'hash',
        fullName: 'Outbox Org',
        role: PrismaUserRole.ORGANIZER,
      },
    });
    const cust = await prisma.user.create({
      data: {
        email: `outbox-cust-${crypto.randomUUID()}@eventx.test`,
        passwordHash: 'hash',
        fullName: 'Outbox Cust',
        role: PrismaUserRole.CUSTOMER,
      },
    });
    createdUserIds.push(org.id, cust.id);

    const venue = await prisma.venue.create({
      data: {
        ownerId: org.id,
        name: `Outbox Venue ${crypto.randomUUID().slice(0, 6)}`,
        city: 'Pune',
        address: '1 MG Road',
        totalCapacity: 10,
      },
    });
    createdVenueIds.push(venue.id);

    const vSeat = await prisma.venueSeat.create({
      data: {
        venueId: venue.id,
        section: 'A',
        rowLabel: '1',
        seatNumber: '1',
        seatCategory: 'GENERAL',
      },
    });

    const event = await prisma.event.create({
      data: {
        organizerId: org.id,
        venueId: venue.id,
        title: 'Outbox Event',
        slug: `outbox-evt-${crypto.randomUUID().slice(0, 8)}`,
        description: 'Testing atomic outbox emission on reservation expiry.',
        category: 'Concert',
        status: 'PUBLISHED',
        startsAt: new Date(Date.now() + 3600_000),
        endsAt: new Date(Date.now() + 7200_000),
      },
    });
    createdEventIds.push(event.id);

    const eSeat = await prisma.eventSeat.create({
      data: {
        eventId: event.id,
        venueSeatId: vSeat.id,
        status: 'HELD',
        priceMinor: 5000,
        currency: 'USD',
      },
    });

    const booking = await prisma.booking.create({
      data: {
        userId: cust.id,
        eventId: event.id,
        status: 'PENDING_PAYMENT',
        totalMinor: 5000,
        currency: 'USD',
        expiresAt: new Date(Date.now() - 60_000),
        items: {
          create: {
            eventSeatId: eSeat.id,
            unitPriceMinor: 5000,
            currency: 'USD',
          },
        },
      },
    });
    createdBookingIds.push(booking.id);

    await prisma.eventSeat.update({
      where: { id: eSeat.id },
      data: { heldByBookingId: booking.id, holdExpiresAt: booking.expiresAt },
    });

    // Trigger expiry sweep -> inserts PENDING outbox event inside the same transaction
    const bookingRepo = new BookingRepository(prisma);
    const expiryWorker = new BookingExpiryWorker(bookingRepo, { sweepIntervalMs: 1000 });
    const swept = await expiryWorker.runOnce();
    expect(swept).toBeGreaterThanOrEqual(1);

    const outboxRow = await prisma.outboxEvent.findFirst({
      where: { aggregateId: booking.id, eventType: 'booking.expired' },
    });
    expect(outboxRow).not.toBeNull();
    expect(outboxRow!.status).toBe(OutboxStatus.PENDING);
    createdOutboxIds.push(outboxRow!.id);

    // Relay pending outbox rows to real RabbitMQ broker
    const outboxRepo = new OutboxRepository(prisma);
    const relayWorker = new OutboxRelayWorker(outboxRepo, rabbit, {
      pollIntervalMs: 500,
      batchSize: 50,
    });

    const publishedCount = await relayWorker.runOnce();
    expect(publishedCount).toBeGreaterThanOrEqual(1);

    const updatedOutbox = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: outboxRow!.id },
    });
    expect(updatedOutbox.status).toBe(OutboxStatus.PUBLISHED);
    expect(updatedOutbox.publishedAt).not.toBeNull();

    // Verify message actually landed in notifications.queue on RabbitMQ
    const ch = await rabbit.ensureChannel();
    const msg = await ch.get(NOTIFICATIONS_QUEUE, { noAck: true });
    expect(msg).not.toBe(false);
    if (msg) {
      const parsed = JSON.parse(msg.content.toString('utf8')) as {
        id: string;
        eventType: string;
        payload: { bookingId: string };
      };
      expect(msg.fields.exchange).toBe(EVENTX_EVENTS_EXCHANGE);
      expect(parsed.eventType).toBe('booking.expired');
      expect(parsed.payload.bookingId).toBe(booking.id);
    }
  });

  it('schedules exponential backoff and transitions outbox event to FAILED when RabbitMQ stays offline', async () => {
    const row = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'BOOKING',
        aggregateId: crypto.randomUUID(),
        eventType: 'booking.confirmed',
        routingKey: 'booking.confirmed',
        payload: { test: true },
        status: 'PENDING',
      },
    });
    createdOutboxIds.push(row.id);

    const offlinePublisher: OutboxPublisher = {
      publishOutboxEvent: async () => {
        throw new Error('RabbitMQ connection refused (ECONNREFUSED)');
      },
    };

    const outboxRepo = new OutboxRepository(prisma);
    const relay = new OutboxRelayWorker(outboxRepo, offlinePublisher, {
      pollIntervalMs: 1000,
      maxRetries: 2,
      baseRetryDelayMs: 5_000,
    });

    // Attempt 1 fails -> stays PENDING with retryCount=1 and future nextRetryAt
    await relay.runOnce();
    const after1 = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: row.id } });
    expect(after1.status).toBe(OutboxStatus.PENDING);
    expect(after1.retryCount).toBe(1);
    expect(after1.lastError).toMatch(/ECONNREFUSED/);
    expect(after1.nextRetryAt.getTime()).toBeGreaterThan(Date.now());

    // Simulate backoff elapsed -> Attempt 2 hits maxRetries=2 -> FAILED
    await prisma.outboxEvent.update({
      where: { id: row.id },
      data: { nextRetryAt: new Date(Date.now() - 1000) },
    });

    await relay.runOnce();
    const after2 = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: row.id } });
    expect(after2.status).toBe(OutboxStatus.FAILED);
    expect(after2.retryCount).toBe(2);
  });
});
