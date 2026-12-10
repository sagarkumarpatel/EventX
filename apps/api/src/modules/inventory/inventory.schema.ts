import { SeatStatus } from '@eventx/shared-types';
import { z } from 'zod';

export const eventIdInventoryParamSchema = z.object({
  eventId: z.string().uuid('Invalid event ID format'),
});

export const pricingTierInputSchema = z.object({
  seatCategory: z.string().trim().min(1, 'seatCategory is required').max(60),
  priceMinor: z.coerce
    .number()
    .int('priceMinor must be an integer in minor currency units')
    .min(1, 'priceMinor must be at least 1')
    .max(100_000_000, 'priceMinor is too large'),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'currency must be a 3-letter ISO code (e.g., USD, INR)'),
});

export const setEventPricingSchema = z.object({
  tiers: z
    .array(pricingTierInputSchema)
    .min(1, 'At least one pricing tier is required')
    .max(50, 'Cannot configure more than 50 pricing tiers'),
});

export const publishPricingOptionsSchema = z
  .object({
    tiers: z.array(pricingTierInputSchema).min(1).max(50).optional(),
    defaultPriceMinor: z.coerce.number().int().min(1).max(100_000_000).optional(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/)
      .optional(),
  })
  .refine(
    (val) =>
      (val.defaultPriceMinor === undefined && val.currency === undefined) ||
      (val.defaultPriceMinor !== undefined && val.currency !== undefined),
    {
      message: 'Both defaultPriceMinor and currency are required when using default pricing',
      path: ['currency'],
    },
  );

export const listEventSeatsQuerySchema = z.object({
  status: z.nativeEnum(SeatStatus).optional(),
  section: z.string().trim().min(1).max(60).optional(),
});

export const updateSeatStatusSchema = z.object({
  seatIds: z
    .array(z.string().uuid('Invalid event seat ID'))
    .min(1, 'At least one seatId is required')
    .max(500, 'Cannot update more than 500 seats at once'),
  status: z.enum([SeatStatus.AVAILABLE, SeatStatus.BLOCKED]),
});

export type PricingTierInput = z.infer<typeof pricingTierInputSchema>;
export type SetEventPricingInput = z.infer<typeof setEventPricingSchema>;
export type PublishPricingOptions = z.infer<typeof publishPricingOptionsSchema>;
export type ListEventSeatsQuery = z.infer<typeof listEventSeatsQuerySchema>;
export type UpdateSeatStatusInput = z.infer<typeof updateSeatStatusSchema>;
