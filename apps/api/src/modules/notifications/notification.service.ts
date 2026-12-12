import { UserRole, type NotificationDto } from '@eventx/shared-types';
import type { Logger } from 'pino';
import type { AuthenticatedUser } from '../../types/express';
import type { EmailSender } from './email-sender.interface';
import type { NotificationRepository } from './notification.repository';
import {
  domainNotificationEnvelopeSchema,
  type ListNotificationsQuery,
} from './notification.schema';
import {
  NonRetryableNotificationError,
  renderDomainNotificationEmail,
  toNotificationDto,
} from './notification.types';

export interface NotificationProcessingResult {
  status: 'SENT' | 'DEDUPLICATED' | 'DEFERRED_IN_FLIGHT';
  notificationId: string;
}

export class NotificationDeliveryAttemptError extends Error {
  constructor(
    public readonly notificationId: string,
    public readonly causeError: unknown,
  ) {
    super(causeError instanceof Error ? causeError.message : 'Notification delivery failed');
    this.name = 'NotificationDeliveryAttemptError';
  }
}

export class NotificationService {
  constructor(
    private readonly notificationRepo: NotificationRepository,
    private readonly emailSender: EmailSender,
    private readonly logger?: Logger,
  ) {}

  public async listNotifications(
    actor: AuthenticatedUser,
    query: ListNotificationsQuery,
  ): Promise<{
    notifications: NotificationDto[];
    meta: { page: number; limit: number; totalItems: number; totalPages: number };
  }> {
    const { items, total } = await this.notificationRepo.listNotifications({
      actorId: actor.id,
      isAdmin: actor.role === UserRole.ADMIN,
      isOrganizer: actor.role === UserRole.ORGANIZER,
      query,
    });

    return {
      notifications: items.map(toNotificationDto),
      meta: {
        page: query.page,
        limit: query.limit,
        totalItems: total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  public async processDomainEvent(params: {
    rawMessage: unknown;
    isRetryDelivery: boolean;
    isRedelivered: boolean;
  }): Promise<NotificationProcessingResult> {
    const parsed = domainNotificationEnvelopeSchema.safeParse(params.rawMessage);
    if (!parsed.success) {
      throw new NonRetryableNotificationError(
        `Invalid notification message envelope: ${parsed.error.issues.map((i) => i.message).join(', ')}`,
      );
    }

    const { id: outboxEventId, eventType, payload } = parsed.data;
    const userId = typeof payload.userId === 'string' ? payload.userId : null;
    if (!userId) {
      throw new NonRetryableNotificationError(
        `Missing payload.userId for notification event ${outboxEventId}`,
      );
    }

    const eventId = typeof payload.eventId === 'string' ? payload.eventId : undefined;
    const context = await this.notificationRepo.findDeliveryContext(userId, eventId);
    const rendered = renderDomainNotificationEmail({
      eventType,
      recipientName: context.recipientName,
      eventTitle: context.eventTitle,
      payload,
    });

    const prepared = await this.notificationRepo.prepareDelivery({
      outboxEventId,
      userId: context.userId,
      eventId: eventId ?? null,
      recipientEmail: context.recipientEmail,
      eventType,
      subject: rendered.subject,
      body: rendered.body,
      isRetryDelivery: params.isRetryDelivery,
      isRedelivered: params.isRedelivered,
    });

    if (prepared.outcome === 'ALREADY_SENT') {
      this.logger?.info(
        { outboxEventId, notificationId: prepared.notification.id },
        'Skipping duplicate notification delivery (already SENT)',
      );
      return {
        status: 'DEDUPLICATED',
        notificationId: prepared.notification.id,
      };
    }

    if (prepared.outcome === 'IN_FLIGHT') {
      this.logger?.info(
        { outboxEventId, notificationId: prepared.notification.id },
        'Deferring concurrent notification delivery already in flight',
      );
      return {
        status: 'DEFERRED_IN_FLIGHT',
        notificationId: prepared.notification.id,
      };
    }

    try {
      await this.emailSender.send({
        notificationId: prepared.notification.id,
        outboxEventId,
        eventType,
        to: context.recipientEmail,
        subject: rendered.subject,
        body: rendered.body,
      });
    } catch (err) {
      throw new NotificationDeliveryAttemptError(prepared.notification.id, err);
    }

    await this.notificationRepo.markSent(prepared.notification.id);

    return {
      status: 'SENT',
      notificationId: prepared.notification.id,
    };
  }

  public async recordFailure(params: {
    notificationId: string;
    errorMessage: string;
    terminal: boolean;
  }): Promise<void> {
    await this.notificationRepo.markFailureState(
      params.notificationId,
      params.errorMessage,
      params.terminal,
    );
  }
}
