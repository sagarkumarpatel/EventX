import { PaymentStatus } from '@eventx/shared-types';
import { z } from 'zod';

export const paymentIdParamSchema = z.object({
  id: z.string().uuid('Invalid payment ID format'),
});

export const createPaymentOrderSchema = z.object({
  bookingId: z.string().uuid('Valid bookingId is required'),
});

export const paymentIdempotencyKeySchema = z
  .string({
    required_error: 'Idempotency-Key header is required',
    invalid_type_error: 'Idempotency-Key header must be a string',
  })
  .trim()
  .min(8, 'Idempotency-Key header must be at least 8 characters')
  .max(128, 'Idempotency-Key header cannot exceed 128 characters');

export const listPaymentsQuerySchema = z.object({
  status: z.nativeEnum(PaymentStatus).optional(),
  bookingId: z.string().uuid('Invalid bookingId filter').optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const refundPaymentSchema = z.object({
  reason: z.string().trim().min(3, 'Refund reason must be at least 3 characters').max(500),
});

export const sandboxCompletePaymentSchema = z.object({
  outcome: z.enum(['SUCCEEDED', 'FAILED']),
  failureReason: z.string().trim().max(500).optional(),
});

export const organizerRevenueOverviewQuerySchema = z.object({
  eventId: z.string().uuid('Invalid eventId filter').optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

export const organizerPaymentRecordsQuerySchema = z.object({
  eventId: z.string().uuid('Invalid eventId filter').optional(),
  status: z.nativeEnum(PaymentStatus).optional(),
  refundOnly: z.enum(['true', 'false']).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type CreatePaymentOrderInput = z.infer<typeof createPaymentOrderSchema>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;
export type RefundPaymentInput = z.infer<typeof refundPaymentSchema>;
export type SandboxCompletePaymentInput = z.infer<typeof sandboxCompletePaymentSchema>;
export type OrganizerRevenueOverviewQuery = z.infer<typeof organizerRevenueOverviewQuerySchema>;
export type OrganizerPaymentRecordsQuery = z.infer<typeof organizerPaymentRecordsQuerySchema>;
