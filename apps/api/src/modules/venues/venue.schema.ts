import { z } from 'zod';

export const venueIdParamSchema = z.object({
  id: z.string().uuid('Invalid venue ID format'),
});

export const createVenueSchema = z.object({
  name: z.string().trim().min(2, 'Venue name must be at least 2 characters').max(200),
  city: z.string().trim().min(2, 'City must be at least 2 characters').max(120),
  address: z.string().trim().min(5, 'Address must be at least 5 characters').max(300),
  totalCapacity: z.coerce
    .number()
    .int('Total capacity must be an integer')
    .min(1, 'Total capacity must be at least 1')
    .max(200_000, 'Total capacity cannot exceed 200,000'),
});

export const updateVenueSchema = createVenueSchema
  .partial()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one venue field must be provided to update',
  });

export const listVenuesQuerySchema = z.object({
  city: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const venueSeatInputSchema = z.object({
  section: z.string().trim().min(1, 'Section is required').max(60),
  rowLabel: z.string().trim().min(1, 'Row label is required').max(30),
  seatNumber: z.string().trim().min(1, 'Seat number is required').max(30),
  seatCategory: z.string().trim().min(1, 'Seat category is required').max(60),
});

export const addVenueSeatsSchema = z.object({
  seats: z
    .array(venueSeatInputSchema)
    .min(1, 'At least one seat is required')
    .max(2000, 'Cannot add more than 2,000 seats in a single request'),
});

export type CreateVenueInput = z.infer<typeof createVenueSchema>;
export type UpdateVenueInput = z.infer<typeof updateVenueSchema>;
export type ListVenuesQuery = z.infer<typeof listVenuesQuerySchema>;
export type VenueSeatInput = z.infer<typeof venueSeatInputSchema>;
export type AddVenueSeatsInput = z.infer<typeof addVenueSeatsSchema>;
