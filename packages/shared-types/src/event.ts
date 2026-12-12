import type { EventCancellationRequestStatus, EventStatus } from './enums';

export interface EventVenueSummaryDto {
  id: string;
  name: string;
  city: string;
  address: string;
  totalCapacity: number;
}

export interface EventCancellationSummaryDto {
  totalAffectedBookings: number;
  cancelledPendingCount: number;
  refundPendingCount: number;
  refundedCount: number;
  failedRefundCount: number;
}

export interface EventCancellationRequestSummaryDto {
  id: string;
  status: EventCancellationRequestStatus;
  reason: string;
  adminNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface EventCancellationRequestDto {
  id: string;
  eventId: string;
  requestedById: string;
  reason: string;
  status: EventCancellationRequestStatus;
  adminNote: string | null;
  reviewedById: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  confirmedPaidBookingsCount?: number;
  event?: {
    id: string;
    title: string;
    slug: string;
    status: EventStatus;
    startsAt: string;
  };
  requestedBy?: {
    id: string;
    fullName: string;
    email: string;
  };
}

export interface CreateEventCancellationRequestDto {
  reason: string;
}

export interface ReviewEventCancellationRequestDto {
  decision: 'APPROVED' | 'REJECTED';
  adminNote?: string;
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
  cancellationSummary?: EventCancellationSummaryDto;
  confirmedPaidBookingsCount?: number;
  latestCancellationRequest?: EventCancellationRequestSummaryDto | null;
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
