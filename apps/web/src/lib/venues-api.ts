import type {
  CreateVenueRequestDto,
  CreateVenueSeatInput,
  PaginationMeta,
  VenueDto,
  VenueSeatDto,
  VenueWithSeatsDto,
} from '@eventx/shared-types';
import { z } from 'zod';
import { apiFetch } from './api-client';

export const createVenueFormSchema = z.object({
  name: z.string().trim().min(2, 'Venue name must be at least 2 characters').max(200),
  city: z.string().trim().min(2, 'City must be at least 2 characters').max(120),
  address: z.string().trim().min(5, 'Address must be at least 5 characters').max(300),
  totalCapacity: z.coerce.number().int().min(1, 'Capacity must be at least 1').max(200_000),
});

export const quickAddSeatsFormSchema = z.object({
  section: z.string().trim().min(1, 'Section is required').max(60),
  rowLabel: z.string().trim().min(1, 'Row is required').max(30),
  seatCount: z.coerce.number().int().min(1, 'At least 1 seat').max(200, 'Max 200 per batch'),
  seatCategory: z.string().trim().min(1, 'Category is required').max(60),
});

export type CreateVenueFormValues = z.infer<typeof createVenueFormSchema>;
export type QuickAddSeatsFormValues = z.infer<typeof quickAddSeatsFormSchema>;

export function generateSeatBatch(values: QuickAddSeatsFormValues): CreateVenueSeatInput[] {
  const seats: CreateVenueSeatInput[] = [];
  for (let i = 1; i <= values.seatCount; i += 1) {
    seats.push({
      section: values.section.trim(),
      rowLabel: values.rowLabel.trim(),
      seatNumber: String(i),
      seatCategory: values.seatCategory.trim(),
    });
  }
  return seats;
}

export async function fetchMyVenues(params?: {
  page?: number;
  limit?: number;
}): Promise<{ venues: VenueDto[]; meta?: PaginationMeta }> {
  const qs = new URLSearchParams();
  if (params?.page !== undefined) qs.set('page', String(params.page));
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));
  const query = qs.toString();
  const res = await apiFetch<VenueDto[]>(`/venues/mine${query ? `?${query}` : ''}`);
  return { venues: res.data, meta: res.meta };
}

export async function fetchVenueById(id: string): Promise<VenueWithSeatsDto> {
  const res = await apiFetch<VenueWithSeatsDto>(`/venues/${encodeURIComponent(id)}`, {
    skipAuthRefresh: true,
  });
  return res.data;
}

export async function createVenue(input: CreateVenueRequestDto): Promise<VenueDto> {
  const res = await apiFetch<VenueDto>('/venues', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function addVenueSeats(
  venueId: string,
  seats: CreateVenueSeatInput[],
): Promise<{ addedCount: number; seats: VenueSeatDto[] }> {
  const res = await apiFetch<{ addedCount: number; seats: VenueSeatDto[] }>(
    `/venues/${encodeURIComponent(venueId)}/seats`,
    {
      method: 'POST',
      body: JSON.stringify({ seats }),
    },
  );
  return res.data;
}

export async function deleteVenue(venueId: string): Promise<{ deletedId: string }> {
  const res = await apiFetch<{ deletedId: string }>(`/venues/${encodeURIComponent(venueId)}`, {
    method: 'DELETE',
  });
  return res.data;
}
