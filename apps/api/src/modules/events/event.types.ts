import crypto from 'node:crypto';
import {
  EventCancellationRequestStatus,
  EventStatus,
  type EventCancellationRequestDto,
  type EventCancellationRequestSummaryDto,
  type EventDto,
  type EventVenueSummaryDto,
  type PopularEventDto,
} from '@eventx/shared-types';
import type {
  EventCancellationRequestStatus as PrismaEventCancellationRequestStatus,
  EventStatus as PrismaEventStatus,
} from '../../generated/prisma';

export interface EventVenueSummaryRecord {
  id: string;
  name: string;
  city: string;
  address: string;
  totalCapacity: number;
}

export interface EventRecord {
  id: string;
  organizerId: string;
  venueId: string;
  title: string;
  slug: string;
  description: string;
  category: string;
  imageUrl: string | null;
  status: PrismaEventStatus;
  startsAt: Date;
  endsAt: Date;
  createdAt: Date;
  updatedAt: Date;
  venue?: EventVenueSummaryRecord;
  confirmedPaidBookingsCount?: number;
  latestCancellationRequest?: EventCancellationRequestSummaryDto | null;
}

export interface EventCancellationRequestRecord {
  id: string;
  eventId: string;
  requestedById: string;
  reason: string;
  status: PrismaEventCancellationRequestStatus;
  adminNote: string | null;
  reviewedById: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  confirmedPaidBookingsCount?: number;
  event?: {
    id: string;
    title: string;
    slug: string;
    status: PrismaEventStatus;
    startsAt: Date;
  };
  requestedBy?: {
    id: string;
    fullName: string;
    email: string;
  };
}

export function toEventCancellationRequestSummaryDto(
  record: Pick<
    EventCancellationRequestRecord,
    'id' | 'status' | 'reason' | 'adminNote' | 'createdAt' | 'reviewedAt'
  >,
): EventCancellationRequestSummaryDto {
  return {
    id: record.id,
    status: record.status as unknown as EventCancellationRequestStatus,
    reason: record.reason,
    adminNote: record.adminNote,
    createdAt: record.createdAt.toISOString(),
    reviewedAt: record.reviewedAt ? record.reviewedAt.toISOString() : null,
  };
}

export function toEventCancellationRequestDto(
  record: EventCancellationRequestRecord,
): EventCancellationRequestDto {
  return {
    id: record.id,
    eventId: record.eventId,
    requestedById: record.requestedById,
    reason: record.reason,
    status: record.status as unknown as EventCancellationRequestStatus,
    adminNote: record.adminNote,
    reviewedById: record.reviewedById,
    reviewedAt: record.reviewedAt ? record.reviewedAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    ...(record.confirmedPaidBookingsCount !== undefined
      ? { confirmedPaidBookingsCount: record.confirmedPaidBookingsCount }
      : {}),
    ...(record.event
      ? {
          event: {
            id: record.event.id,
            title: record.event.title,
            slug: record.event.slug,
            status: record.event.status as unknown as EventStatus,
            startsAt: record.event.startsAt.toISOString(),
          },
        }
      : {}),
    ...(record.requestedBy ? { requestedBy: record.requestedBy } : {}),
  };
}

export function toEventVenueSummaryDto(venue: EventVenueSummaryRecord): EventVenueSummaryDto {
  return {
    id: venue.id,
    name: venue.name,
    city: venue.city,
    address: venue.address,
    totalCapacity: venue.totalCapacity,
  };
}

export function toEventDto(event: EventRecord): EventDto {
  return {
    id: event.id,
    organizerId: event.organizerId,
    venueId: event.venueId,
    title: event.title,
    slug: event.slug,
    description: event.description,
    category: event.category,
    imageUrl: event.imageUrl,
    status: event.status as unknown as EventStatus,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt.toISOString(),
    createdAt: event.createdAt.toISOString(),
    updatedAt: event.updatedAt.toISOString(),
    ...(event.venue ? { venue: toEventVenueSummaryDto(event.venue) } : {}),
    ...(event.confirmedPaidBookingsCount !== undefined
      ? { confirmedPaidBookingsCount: event.confirmedPaidBookingsCount }
      : {}),
    ...(event.latestCancellationRequest !== undefined
      ? { latestCancellationRequest: event.latestCancellationRequest }
      : {}),
  };
}

export function toPopularEventDto(event: EventRecord, bookingCount: number): PopularEventDto {
  return {
    ...toEventDto(event),
    bookingCount,
  };
}

export function generateEventSlug(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180);

  const suffix = crypto.randomBytes(3).toString('hex');
  return base.length > 0 ? `${base}-${suffix}` : `event-${suffix}`;
}
