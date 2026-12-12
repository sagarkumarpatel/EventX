import type {
  CreateEventRequestDto,
  EventCancellationRequestDto,
  EventDto,
  EventStatus,
  ListEventsQueryDto,
  PaginationMeta,
  PopularEventDto,
  PricingTierInputDto,
  UpdateEventRequestDto,
} from '@eventx/shared-types';
import { z } from 'zod';
import { apiFetch } from './api-client';

export const createEventFormSchema = z
  .object({
    venueId: z.string().uuid('Please select a venue'),
    title: z.string().trim().min(3, 'Title must be at least 3 characters').max(200),
    category: z.string().trim().min(2, 'Category must be at least 2 characters').max(80),
    description: z
      .string()
      .trim()
      .min(10, 'Description must be at least 10 characters')
      .max(10_000),
    imageUrl: z
      .string()
      .trim()
      .refine(
        (val) => {
          if (!val) return true;
          try {
            const parsed = new URL(val);
            return parsed.protocol === 'http:' || parsed.protocol === 'https:';
          } catch {
            return false;
          }
        },
        { message: 'Cover image URL must be a valid http(s) URL' },
      )
      .optional(),
    startsAtLocal: z.string().min(1, 'Start date/time is required'),
    endsAtLocal: z.string().min(1, 'End date/time is required'),
  })
  .refine(
    (v) => {
      const start = new Date(v.startsAtLocal);
      return !Number.isNaN(start.getTime()) && start > new Date();
    },
    {
      message: 'Start date/time must be in the future',
      path: ['startsAtLocal'],
    },
  )
  .refine(
    (v) => {
      const start = new Date(v.startsAtLocal);
      const end = new Date(v.endsAtLocal);
      return !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end > start;
    },
    {
      message: 'End time must be after start time',
      path: ['endsAtLocal'],
    },
  );

export type CreateEventFormValues = z.infer<typeof createEventFormSchema>;

export function buildEventsQueryString(query: ListEventsQueryDto): string {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.category?.trim()) params.set('category', query.category.trim());
  if (query.city?.trim()) params.set('city', query.city.trim());
  if (query.dateFrom) params.set('dateFrom', query.dateFrom);
  if (query.dateTo) params.set('dateTo', query.dateTo);
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function buildPopularEventsQueryString(limit?: number): string {
  if (limit === undefined) {
    return '';
  }
  const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)));
  return `?limit=${safeLimit}`;
}

export async function fetchPublicEvents(
  query: ListEventsQueryDto = {},
): Promise<{ events: EventDto[]; meta?: PaginationMeta }> {
  const qs = buildEventsQueryString(query);
  const res = await apiFetch<EventDto[]>(`/events${qs}`, { skipAuthRefresh: true });
  return { events: res.data, meta: res.meta };
}

export async function fetchPopularEvents(limit = 3): Promise<PopularEventDto[]> {
  const qs = buildPopularEventsQueryString(limit);
  const res = await apiFetch<PopularEventDto[]>(`/events/popular${qs}`, { skipAuthRefresh: true });
  return res.data;
}

export async function fetchPublicEvent(idOrSlug: string): Promise<EventDto> {
  const res = await apiFetch<EventDto>(`/events/${encodeURIComponent(idOrSlug)}`, {
    skipAuthRefresh: true,
  });
  return res.data;
}

export async function fetchMyEvents(params?: {
  status?: EventStatus;
  q?: string;
  page?: number;
  limit?: number;
}): Promise<{ events: EventDto[]; meta?: PaginationMeta }> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set('status', params.status);
  if (params?.q?.trim()) qs.set('q', params.q.trim());
  if (params?.page !== undefined) qs.set('page', String(params.page));
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));
  const query = qs.toString();
  const res = await apiFetch<EventDto[]>(`/events/mine${query ? `?${query}` : ''}`);
  return { events: res.data, meta: res.meta };
}

export async function createEvent(input: CreateEventRequestDto): Promise<EventDto> {
  const res = await apiFetch<EventDto>('/events', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function updateEvent(id: string, input: UpdateEventRequestDto): Promise<EventDto> {
  const res = await apiFetch<EventDto>(`/events/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return res.data;
}

export interface PublishEventPricingOptions {
  tiers?: PricingTierInputDto[];
  defaultPriceMinor?: number;
  currency?: string;
}

export async function publishEvent(
  id: string,
  pricingOptions?: PublishEventPricingOptions,
): Promise<EventDto> {
  const hasOptions =
    pricingOptions !== undefined &&
    (pricingOptions.tiers !== undefined ||
      pricingOptions.defaultPriceMinor !== undefined ||
      pricingOptions.currency !== undefined);

  const res = await apiFetch<EventDto>(`/events/${encodeURIComponent(id)}/publish`, {
    method: 'POST',
    ...(hasOptions ? { body: JSON.stringify(pricingOptions) } : {}),
  });
  return res.data;
}

export async function cancelEvent(id: string): Promise<EventDto> {
  const res = await apiFetch<EventDto>(`/events/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  });
  return res.data;
}

export async function requestEventCancellation(
  id: string,
  reason: string,
): Promise<EventCancellationRequestDto> {
  const res = await apiFetch<EventCancellationRequestDto>(
    `/events/${encodeURIComponent(id)}/cancel-request`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    },
  );
  return res.data;
}
