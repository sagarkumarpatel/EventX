import type { EventStatus } from './enums';

export interface EventVenueSummaryDto {
  id: string;
  name: string;
  city: string;
  address: string;
  totalCapacity: number;
}

export interface EventDto {
  id: string;
  organizerId: string;
  venueId: string;
  title: string;
  slug: string;
  description: string;
  category: string;
  imageUrl: string | null;
  status: EventStatus;
  startsAt: string;
  endsAt: string;
  createdAt: string;
  updatedAt: string;
  venue?: EventVenueSummaryDto;
}

export interface CreateEventRequestDto {
  venueId: string;
  title: string;
  description: string;
  category: string;
  imageUrl?: string | null;
  startsAt: string;
  endsAt: string;
}

export interface UpdateEventRequestDto {
  venueId?: string;
  title?: string;
  description?: string;
  category?: string;
  imageUrl?: string | null;
  startsAt?: string;
  endsAt?: string;
}

export interface ListEventsQueryDto {
  q?: string;
  category?: string;
  city?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
}

export interface PopularEventDto extends EventDto {
  bookingCount: number;
}

export interface ListPopularEventsQueryDto {
  limit?: number;
}
