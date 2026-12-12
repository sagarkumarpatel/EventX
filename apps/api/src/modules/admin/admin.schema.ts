import {
  BookingStatus,
  EventCancellationRequestStatus,
  EventStatus,
  NotificationStatus,
  PaymentStatus,
  UserRole,
} from '@eventx/shared-types';
import { z } from 'zod';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseDateBoundary(value: string, boundary: 'start' | 'end'): Date {
  if (DATE_ONLY_REGEX.test(value)) {
    return new Date(`${value}T${boundary === 'start' ? '00:00:00.000' : '23:59:59.999'}Z`);
  }
  return new Date(value);
}

function makeOptionalDateSchema(boundary: 'start' | 'end') {
  return z
    .string()
    .trim()
    .min(1)
    .refine(
      (val) => {
        if (DATE_ONLY_REGEX.test(val)) {
          return !Number.isNaN(parseDateBoundary(val, boundary).getTime());
        }
        return !Number.isNaN(Date.parse(val));
      },
      { message: 'Must be a valid ISO datetime or YYYY-MM-DD date string' },
    )
    .transform((val) => parseDateBoundary(val, boundary));
}

export const adminUuidParamSchema = z.object({
  id: z.string().uuid(),
});

export const adminListUsersQuerySchema = z.object({
  role: z.nativeEnum(UserRole).optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((val) => val === 'true')
    .optional(),
  search: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminUpdateUserSchema = z
  .object({
    role: z.nativeEnum(UserRole).optional(),
    isActive: z.boolean().optional(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .refine((data) => data.role !== undefined || data.isActive !== undefined, {
    message: 'At least one of `role` or `isActive` must be provided',
  });

export const adminListEventsQuerySchema = z.object({
  status: z.union([z.nativeEnum(EventStatus), z.literal('EXPIRED')]).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  organizerId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminModerateEventSchema = z.object({
  status: z.nativeEnum(EventStatus),
  reason: z.string().trim().min(1).max(500).optional(),
});

export const adminListBookingsQuerySchema = z
  .object({
    status: z.nativeEnum(BookingStatus).optional(),
    eventStatus: z.nativeEnum(EventStatus).optional(),
    eventId: z.string().uuid().optional(),
    userId: z.string().uuid().optional(),
    from: makeOptionalDateSchema('start').optional(),
    to: makeOptionalDateSchema('end').optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((data) => !data.from || !data.to || data.from.getTime() <= data.to.getTime(), {
    message: '`from` date must be earlier than or equal to `to` date',
    path: ['to'],
  });

export const adminListAuditLogsQuerySchema = z.object({
  action: z.string().trim().min(1).max(80).optional(),
  targetType: z.string().trim().min(1).max(60).optional(),
  actorId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminListCancellationRequestsQuerySchema = z.object({
  status: z.nativeEnum(EventCancellationRequestStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminReviewCancellationRequestSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  adminNote: z.string().trim().max(500).optional(),
});

export const adminListPaymentsQuerySchema = z
  .object({
    eventId: z.string().uuid().optional(),
    status: z.nativeEnum(PaymentStatus).optional(),
    refundOnly: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    search: z.string().trim().min(1).max(120).optional(),
    from: makeOptionalDateSchema('start').optional(),
    to: makeOptionalDateSchema('end').optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((data) => !data.from || !data.to || data.from.getTime() <= data.to.getTime(), {
    message: '`from` date must be earlier than or equal to `to` date',
    path: ['to'],
  });

export const adminListNotificationsQuerySchema = z.object({
  eventId: z.string().uuid().optional(),
  status: z.nativeEnum(NotificationStatus).optional(),
  eventType: z.string().trim().min(1).max(80).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
