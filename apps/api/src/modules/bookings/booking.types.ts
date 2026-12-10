import type { BookingDto, BookingItemDto, BookingStatus } from '@eventx/shared-types';
import type { Prisma, PrismaClient } from '../../generated/prisma';

export type BookingTx = Prisma.TransactionClient;

export const bookingDetailInclude = {
  event: {
    select: {
      id: true,
      title: true,
      slug: true,
      startsAt: true,
      endsAt: true,
      venue: {
        select: {
          id: true,
          name: true,
          city: true,
          address: true,
        },
      },
    },
  },
  items: {
    include: {
      eventSeat: {
        include: {
          venueSeat: {
            select: {
              section: true,
              rowLabel: true,
              seatNumber: true,
              seatCategory: true,
            },
          },
        },
      },
    },
    orderBy: [
      { eventSeat: { venueSeat: { section: 'asc' } } },
      { eventSeat: { venueSeat: { rowLabel: 'asc' } } },
      { eventSeat: { venueSeat: { seatNumber: 'asc' } } },
    ],
  },
} satisfies Prisma.BookingInclude;

export type BookingWithDetailsRecord = Prisma.BookingGetPayload<{
  include: typeof bookingDetailInclude;
}>;

export type BookingItemWithSeatRecord = BookingWithDetailsRecord['items'][number];

export interface RedisHoldTracker {
  status: string;
  set?(key: string, value: string, mode: 'EX', durationSeconds: number): Promise<unknown>;
  del?(...keys: string[]): Promise<number>;
}

export interface CreateBookingResult {
  replayed: boolean;
  statusCode: number;
  booking: BookingDto;
}

export function toBookingItemDto(item: BookingItemWithSeatRecord): BookingItemDto {
  return {
    id: item.id,
    bookingId: item.bookingId,
    eventSeatId: item.eventSeatId,
    section: item.eventSeat.venueSeat.section,
    rowLabel: item.eventSeat.venueSeat.rowLabel,
    seatNumber: item.eventSeat.venueSeat.seatNumber,
    seatCategory: item.eventSeat.venueSeat.seatCategory,
    unitPriceMinor: item.unitPriceMinor,
    currency: item.currency,
    createdAt: item.createdAt.toISOString(),
  };
}

export function toBookingDto(record: BookingWithDetailsRecord): BookingDto {
  return {
    id: record.id,
    userId: record.userId,
    eventId: record.eventId,
    status: record.status as unknown as BookingStatus,
    totalMinor: record.totalMinor,
    currency: record.currency,
    expiresAt: record.expiresAt.toISOString(),
    confirmedAt: record.confirmedAt ? record.confirmedAt.toISOString() : null,
    cancelledAt: record.cancelledAt ? record.cancelledAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    event: {
      id: record.event.id,
      title: record.event.title,
      slug: record.event.slug,
      startsAt: record.event.startsAt.toISOString(),
      endsAt: record.event.endsAt.toISOString(),
      venue: record.event.venue
        ? {
            id: record.event.venue.id,
            name: record.event.venue.name,
            city: record.event.venue.city,
            address: record.event.venue.address,
          }
        : undefined,
    },
    items: record.items.map(toBookingItemDto),
  };
}

export type BookingPrismaClient = PrismaClient;
