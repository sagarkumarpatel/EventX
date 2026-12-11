import crypto from 'node:crypto';
import {
  EventStatus,
  type EventDto,
  type EventVenueSummaryDto,
  type PopularEventDto,
} from '@eventx/shared-types';
import type { EventStatus as PrismaEventStatus } from '../../generated/prisma';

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
