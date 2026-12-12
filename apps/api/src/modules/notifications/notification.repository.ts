import { randomUUID } from 'node:crypto';
import {
  NotificationStatus as PrismaNotificationStatus,
  Prisma,
  type Notification as PrismaNotification,
  type PrismaClient,
} from '../../generated/prisma';
import type { ListNotificationsQuery } from './notification.schema';
import { NonRetryableNotificationError } from './notification.types';

const IN_FLIGHT_LEASE_MS = 30_000;

export interface DeliveryContext {
  userId: string;
  recipientEmail: string;
  recipientName: string;
  eventTitle: string | null;
}

export interface PrepareDeliveryResult {
  outcome: 'PROCEED' | 'ALREADY_SENT' | 'IN_FLIGHT';
  notification: PrismaNotification;
}

export class NotificationRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async findDeliveryContext(userId: string, eventId?: string): Promise<DeliveryContext> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, fullName: true },
    });

    if (!user) {
      throw new NonRetryableNotificationError(`Recipient user ${userId} does not exist`);
    }

    let eventTitle: string | null = null;
    if (eventId) {
      const event = await this.prisma.event.findUnique({
        where: { id: eventId },
        select: { title: true },
      });
      eventTitle = event?.title ?? null;
    }

    return {
      userId: user.id,
      recipientEmail: user.email,
      recipientName: user.fullName,
      eventTitle,
    };
  }

  /**
   * Claims or deduplicates delivery using UNIQUE(outbox_event_id).
   * Uses INSERT ... ON CONFLICT DO NOTHING to avoid PostgreSQL 25P02 aborted-tx state,
   * followed by FOR UPDATE when a notification row already exists.
   */
  public async prepareDelivery(params: {
    outboxEventId: string;
    userId: string;
    eventId?: string | null;
    recipientEmail: string;
    eventType: string;
    subject: string;
    body: string;
    isRetryDelivery: boolean;
    isRedelivered: boolean;
  }): Promise<PrepareDeliveryResult> {
    return this.prisma.$transaction(async (tx) => {
      const candidateId = randomUUID();
      const inserted = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO notifications (
          id, outbox_event_id, user_id, event_id, recipient_email, event_type, channel,
          subject, body, status, attempt_count, created_at, updated_at
        ) VALUES (
          ${candidateId}::uuid,
          ${params.outboxEventId}::uuid,
          ${params.userId}::uuid,
          ${params.eventId ?? null}::uuid,
          ${params.recipientEmail},
          ${params.eventType},
          'EMAIL'::"NotificationChannel",
          ${params.subject},
          ${params.body},
          'PENDING'::"NotificationStatus",
          1,
          NOW(),
          NOW()
        )
        ON CONFLICT (outbox_event_id) DO NOTHING
        RETURNING id
      `;

      const insertedRow = inserted[0];
      if (insertedRow) {
        const created = await tx.notification.findUniqueOrThrow({
          where: { id: insertedRow.id },
        });
        return { outcome: 'PROCEED', notification: created };
      }

      const lockedRows = await tx.$queryRaw<
        Array<{ id: string; status: string; updated_at: Date }>
      >`
        SELECT id, status::text AS status, updated_at
        FROM notifications
        WHERE outbox_event_id = ${params.outboxEventId}::uuid
        FOR UPDATE
      `;

      const existing = lockedRows[0];
      if (!existing) {
        throw new Error(`Notification row for outboxEventId ${params.outboxEventId} vanished`);
      }

      if (existing.status === PrismaNotificationStatus.SENT) {
        const sentRow = await tx.notification.findUniqueOrThrow({ where: { id: existing.id } });
        return { outcome: 'ALREADY_SENT', notification: sentRow };
      }

      const leaseActive = Date.now() - existing.updated_at.getTime() < IN_FLIGHT_LEASE_MS;
      if (
        existing.status === PrismaNotificationStatus.PENDING &&
        !params.isRetryDelivery &&
        !params.isRedelivered &&
        leaseActive
      ) {
        const inFlightRow = await tx.notification.findUniqueOrThrow({ where: { id: existing.id } });
        return { outcome: 'IN_FLIGHT', notification: inFlightRow };
      }

      const updated = await tx.notification.update({
        where: { id: existing.id },
        data: {
          status: PrismaNotificationStatus.PENDING,
          attemptCount: { increment: 1 },
          subject: params.subject,
          body: params.body,
          updatedAt: new Date(),
        },
      });

      return { outcome: 'PROCEED', notification: updated };
    });
  }

  public async markSent(notificationId: string): Promise<void> {
    await this.prisma.notification.update({
      where: { id: notificationId },
      data: {
        status: PrismaNotificationStatus.SENT,
        sentAt: new Date(),
        errorMessage: null,
      },
    });
  }

  public async markFailureState(
    notificationId: string,
    errorMessage: string,
    terminal: boolean,
  ): Promise<void> {
    await this.prisma.notification.update({
      where: { id: notificationId },
      data: {
        status: terminal ? PrismaNotificationStatus.FAILED : PrismaNotificationStatus.PENDING,
        errorMessage: errorMessage.slice(0, 500),
      },
    });
  }

  public async listNotifications(params: {
    actorId: string;
    isAdmin: boolean;
    isOrganizer?: boolean;
    query: ListNotificationsQuery;
  }): Promise<{ items: PrismaNotification[]; total: number }> {
    const scopeWhere: Prisma.NotificationWhereInput = params.isAdmin
      ? {}
      : params.isOrganizer
        ? {
            OR: [{ userId: params.actorId }, { event: { organizerId: params.actorId } }],
          }
        : { userId: params.actorId };

    const where: Prisma.NotificationWhereInput = {
      ...scopeWhere,
      ...(params.query.status
        ? { status: params.query.status as unknown as PrismaNotificationStatus }
        : {}),
    };

    const skip = (params.query.page - 1) * params.query.limit;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: params.query.limit,
      }),
      this.prisma.notification.count({ where }),
    ]);

    return { items, total };
  }
}
