import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NotificationStatus, OutboxStatus } from '@eventx/shared-types';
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
import type { EmailMessage, EmailSender } from './email-sender.interface';
import { NotificationConsumerWorker } from './notification-consumer.worker';
import { NotificationRepository } from './notification.repository';
import { NotificationService } from './notification.service';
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

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs = 5_000,
  intervalMs = 50,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for async condition`);
}

describe.sequential('Transactional Outbox & RabbitMQ Topology (PostgreSQL + RabbitMQ)', () => {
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
      await prisma.notification.deleteMany({ where: { outboxEventId: { in: createdOutboxIds } } });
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

    // Verify message actually landed in notifications.queue on RabbitMQ (drain sibling test events if running in parallel)
    const ch = await rabbit.ensureChannel();
    let matchedMsg: { exchange: string; eventType: string; bookingId: string } | null = null;
    for (let i = 0; i < 25; i += 1) {
      const msg = await ch.get(NOTIFICATIONS_QUEUE, { noAck: true });
      if (!msg) {
        break;
      }
      const parsed = JSON.parse(msg.content.toString('utf8')) as {
        id: string;
        eventType: string;
        payload: { bookingId: string };
      };
      if (parsed.payload?.bookingId === booking.id) {
        matchedMsg = {
          exchange: msg.fields.exchange,
          eventType: parsed.eventType,
          bookingId: parsed.payload.bookingId,
        };
        break;
      }
    }
    expect(matchedMsg).toEqual({
      exchange: EVENTX_EVENTS_EXCHANGE,
      eventType: 'booking.expired',
      bookingId: booking.id,
    });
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

  it('delivers outbox messages end-to-end via RabbitMQ consumer, deduplicates replays, and recovers retries cleanly', async () => {
    const ch = await rabbit.ensureChannel();
    await ch.purgeQueue(NOTIFICATIONS_QUEUE);
    await ch.purgeQueue(NOTIFICATIONS_RETRY_QUEUE);
    await ch.purgeQueue(NOTIFICATIONS_DLQ);

    const user = await prisma.user.create({
      data: {
        email: `e2e-notif-${crypto.randomUUID()}@eventx.test`,
        passwordHash: 'hash',
        fullName: 'E2E Listener',
        role: PrismaUserRole.CUSTOMER,
      },
    });
    createdUserIds.push(user.id);

    const outboxSuccess = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'BOOKING',
        aggregateId: crypto.randomUUID(),
        eventType: 'booking.confirmed',
        routingKey: 'booking.confirmed',
        payload: {
          bookingId: crypto.randomUUID(),
          userId: user.id,
          totalMinor: 12000,
          currency: 'USD',
          seatCount: 2,
          lateRecovered: false,
        },
        status: 'PENDING',
      },
    });

    const outboxRetryRecover = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'PAYMENT',
        aggregateId: crypto.randomUUID(),
        eventType: 'payment.succeeded',
        routingKey: 'payment.succeeded',
        payload: {
          paymentId: crypto.randomUUID(),
          bookingId: crypto.randomUUID(),
          userId: user.id,
          amountMinor: 12000,
          currency: 'USD',
        },
        status: 'PENDING',
      },
    });
    createdOutboxIds.push(outboxSuccess.id, outboxRetryRecover.id);

    const attemptsByOutboxId = new Map<string, number>();
    const deliveredMessages: EmailMessage[] = [];
    const flakySender: EmailSender = {
      send: async (msg) => {
        const count = (attemptsByOutboxId.get(msg.outboxEventId) ?? 0) + 1;
        attemptsByOutboxId.set(msg.outboxEventId, count);
        if (msg.outboxEventId === outboxRetryRecover.id && count === 1) {
          throw new Error('Transient SMTP 421 busy');
        }
        deliveredMessages.push(msg);
      },
    };

    const notificationRepo = new NotificationRepository(prisma);
    const notificationService = new NotificationService(notificationRepo, flakySender);
    const consumerWorker = new NotificationConsumerWorker(rabbit, notificationService, {
      maxRetries: 2,
      retryDelayMs: 120,
      prefetchCount: 5,
    });

    const outboxRepo = new OutboxRepository(prisma);
    const relayWorker = new OutboxRelayWorker(outboxRepo, rabbit, { pollIntervalMs: 500 });

    await consumerWorker.start();
    try {
      await relayWorker.runOnce();

      await waitForCondition(async () => {
        const rows = await prisma.notification.findMany({
          where: { outboxEventId: { in: [outboxSuccess.id, outboxRetryRecover.id] } },
        });
        return rows.length === 2 && rows.every((r) => r.status === NotificationStatus.SENT);
      }, 6_000);

      // Publish duplicate copy of outboxSuccess directly to RabbitMQ -> consumer must deduplicate & ACK
      await rabbit.publishOutboxEvent({
        id: outboxSuccess.id,
        eventType: 'booking.confirmed',
        routingKey: 'booking.confirmed',
        payload: outboxSuccess.payload,
      });

      await waitForCondition(async () => {
        const queueState = await ch.checkQueue(NOTIFICATIONS_QUEUE);
        return queueState.messageCount === 0;
      }, 4_000);

      const notifSuccess = await prisma.notification.findUniqueOrThrow({
        where: { outboxEventId: outboxSuccess.id },
      });
      const notifRecovered = await prisma.notification.findUniqueOrThrow({
        where: { outboxEventId: outboxRetryRecover.id },
      });

      expect(notifSuccess.status).toBe(NotificationStatus.SENT);
      expect(notifSuccess.attemptCount).toBe(1);
      expect(notifRecovered.status).toBe(NotificationStatus.SENT);
      expect(notifRecovered.attemptCount).toBe(2);
      expect(notifRecovered.errorMessage).toBeNull();
      expect(deliveredMessages.filter((m) => m.outboxEventId === outboxSuccess.id)).toHaveLength(1);
    } finally {
      await consumerWorker.stop();
    }
  });

  it('routes permanently failing notification messages to notifications.dlq and marks DB row FAILED', async () => {
    const ch = await rabbit.ensureChannel();
    await ch.purgeQueue(NOTIFICATIONS_QUEUE);
    await ch.purgeQueue(NOTIFICATIONS_RETRY_QUEUE);
    await ch.purgeQueue(NOTIFICATIONS_DLQ);

    const user = await prisma.user.create({
      data: {
        email: `dlq-notif-${crypto.randomUUID()}@eventx.test`,
        passwordHash: 'hash',
        fullName: 'DLQ User',
        role: PrismaUserRole.CUSTOMER,
      },
    });
    createdUserIds.push(user.id);

    const failingOutboxId = crypto.randomUUID();
    createdOutboxIds.push(failingOutboxId);

    const alwaysFailingSender: EmailSender = {
      send: async () => {
        throw new Error('Permanent SMTP 550 mailbox unavailable');
      },
    };

    const notificationRepo = new NotificationRepository(prisma);
    const notificationService = new NotificationService(notificationRepo, alwaysFailingSender);
    const consumerWorker = new NotificationConsumerWorker(rabbit, notificationService, {
      maxRetries: 1,
      retryDelayMs: 100,
      prefetchCount: 5,
    });

    await consumerWorker.start();
    try {
      await rabbit.publishOutboxEvent({
        id: failingOutboxId,
        eventType: 'payment.failed',
        routingKey: 'payment.failed',
        payload: {
          paymentId: crypto.randomUUID(),
          bookingId: crypto.randomUUID(),
          userId: user.id,
          amountMinor: 2500,
          currency: 'USD',
          reason: 'Card declined',
        },
      });

      await waitForCondition(async () => {
        const row = await prisma.notification.findUnique({
          where: { outboxEventId: failingOutboxId },
        });
        const dlqState = await ch.checkQueue(NOTIFICATIONS_DLQ);
        return row?.status === NotificationStatus.FAILED && dlqState.messageCount >= 1;
      }, 6_000);

      const failedRow = await prisma.notification.findUniqueOrThrow({
        where: { outboxEventId: failingOutboxId },
      });
      expect(failedRow.status).toBe(NotificationStatus.FAILED);
      expect(failedRow.attemptCount).toBe(2);
      expect(failedRow.errorMessage).toMatch(/SMTP 550/);

      const dlqMsg = await ch.get(NOTIFICATIONS_DLQ, { noAck: true });
      expect(dlqMsg).not.toBe(false);
      if (dlqMsg) {
        const parsed = JSON.parse(dlqMsg.content.toString('utf8')) as { id: string };
        expect(parsed.id).toBe(failingOutboxId);
      }
    } finally {
      await consumerWorker.stop();
    }
  });
});
