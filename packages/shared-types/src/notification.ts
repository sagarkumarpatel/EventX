import type { NotificationChannel, NotificationStatus, OutboxStatus } from './enums';

export type DomainNotificationEventType =
  | 'booking.confirmed'
  | 'booking.expired'
  | 'payment.succeeded'
  | 'payment.failed'
  | 'payment.refunded';

export interface NotificationDto {
  id: string;
  outboxEventId: string;
  userId: string;
  eventId: string | null;
  recipientEmail: string;
  eventType: string;
  channel: NotificationChannel;
  subject: string;
  body: string;
  status: NotificationStatus;
  attemptCount: number;
  errorMessage: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface ListNotificationsQueryDto {
  status?: NotificationStatus;
  page?: number;
  limit?: number;
}

export interface OutboxEventDto {
  id: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  routingKey: string;
  status: OutboxStatus;
  retryCount: number;
  publishedAt: string | null;
  createdAt: string;
}
