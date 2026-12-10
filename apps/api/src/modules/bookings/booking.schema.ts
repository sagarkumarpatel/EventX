import { BookingStatus } from '@eventx/shared-types';
import { z } from 'zod';

export const MAX_SEATS_PER_BOOKING = 10;

export const bookingIdParamSchema = z.object({
  id: z.string().uuid('Invalid booking ID format'),
});

export const createBookingSchema = z.object({
  eventId: z.string().uuid('Valid eventId is required'),
  seatIds: z
    .array(z.string().uuid('Invalid event seat ID'))
    .min(1, 'At least one seat must be selected')
    .max(
      MAX_SEATS_PER_BOOKING,
      `Cannot reserve more than ${MAX_SEATS_PER_BOOKING} seats in a single booking`,
    ),
});

export const idempotencyKeyHeaderSchema = z
  .string({
    required_error: 'Idempotency-Key header is required',
    invalid_type_error: 'Idempotency-Key header must be a string',
  })
  .trim()
  .min(8, 'Idempotency-Key header must be at least 8 characters')
  .max(128, 'Idempotency-Key header cannot exceed 128 characters');

export const listBookingsQuerySchema = z.object({
  status: z.nativeEnum(BookingStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type CreateBookingInput = z.infer<typeof createBookingSchema>;
export type ListBookingsQuery = z.infer<typeof listBookingsQuerySchema>;
