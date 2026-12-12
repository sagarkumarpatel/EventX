import { EventStatus } from '@eventx/shared-types';
import { z } from 'zod';

export const eventIdParamSchema = z.object({
  id: z.string().uuid('Invalid event ID format'),
});

export const eventIdOrSlugParamSchema = z.object({
  idOrSlug: z.string().trim().min(1, 'Event ID or slug is required').max(240),
});

export const createEventSchema = z
  .object({
    venueId: z.string().uuid('Valid venueId is required'),
    title: z.string().trim().min(3, 'Title must be at least 3 characters').max(200),
    description: z
      .string()
      .trim()
      .min(10, 'Description must be at least 10 characters')
      .max(10_000),
    category: z.string().trim().min(2, 'Category must be at least 2 characters').max(80),
    imageUrl: z.string().trim().url('imageUrl must be a valid URL').max(500).nullable().optional(),
    startsAt: z.string().datetime('startsAt must be an ISO-8601 datetime'),
    endsAt: z.string().datetime('endsAt must be an ISO-8601 datetime'),
  })
  .refine((data) => new Date(data.endsAt) > new Date(data.startsAt), {
    message: 'endsAt must be after startsAt',
    path: ['endsAt'],
  })
  .refine((data) => new Date(data.startsAt) > new Date(), {
    message: 'startsAt must be in the future',
    path: ['startsAt'],
  });

export const updateEventSchema = z
  .object({
    venueId: z.string().uuid('Valid venueId is required').optional(),
    title: z.string().trim().min(3).max(200).optional(),
    description: z.string().trim().min(10).max(10_000).optional(),
    category: z.string().trim().min(2).max(80).optional(),
    imageUrl: z.string().trim().url('imageUrl must be a valid URL').max(500).nullable().optional(),
    startsAt: z.string().datetime('startsAt must be an ISO-8601 datetime').optional(),
    endsAt: z.string().datetime('endsAt must be an ISO-8601 datetime').optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one event field must be provided to update',
  });

export const listPublicEventsQuerySchema = z.object({
  q: z.string().trim().min(1).max(120).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  city: z.string().trim().min(1).max(120).optional(),
  dateFrom: z.string().datetime().optional(),
  dateTo: z.string().datetime().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const listOrganizerEventsQuerySchema = z.object({
  status: z.nativeEnum(EventStatus).optional(),
  q: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const listPopularEventsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(20).default(6),
});

export const createEventCancellationRequestSchema = z.object({
  reason: z.string().trim().min(10, 'Cancellation reason must be at least 10 characters').max(2000),
});

export type CreateEventInput = z.infer<typeof createEventSchema>;
export type UpdateEventInput = z.infer<typeof updateEventSchema>;
export type ListPublicEventsQuery = z.infer<typeof listPublicEventsQuerySchema>;
export type ListOrganizerEventsQuery = z.infer<typeof listOrganizerEventsQuerySchema>;
export type ListPopularEventsQuery = z.infer<typeof listPopularEventsQuerySchema>;
export type CreateEventCancellationRequestInput = z.infer<
  typeof createEventCancellationRequestSchema
>;
