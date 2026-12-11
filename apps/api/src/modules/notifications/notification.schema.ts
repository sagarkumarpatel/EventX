import { NotificationStatus } from '@eventx/shared-types';
import { z } from 'zod';

export const listNotificationsQuerySchema = z.object({
  status: z.nativeEnum(NotificationStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const domainNotificationEnvelopeSchema = z.object({
  id: z.string().uuid('Invalid outbox event ID'),
  eventType: z.enum([
    'booking.confirmed',
    'booking.expired',
    'payment.succeeded',
    'payment.failed',
    'payment.refunded',
  ]),
  payload: z.record(z.unknown()),
});

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;
export type DomainNotificationEnvelope = z.infer<typeof domainNotificationEnvelopeSchema>;
