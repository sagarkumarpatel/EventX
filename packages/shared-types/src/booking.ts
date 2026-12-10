import type { BookingStatus } from './enums';

export interface BookingItemDto {
  id: string;
  bookingId: string;
  eventSeatId: string;
  section: string;
  rowLabel: string;
  seatNumber: string;
  seatCategory: string;
  unitPriceMinor: number;
  currency: string;
  createdAt: string;
}

export interface BookingEventSummaryDto {
  id: string;
  title: string;
  slug: string;
  startsAt: string;
  endsAt: string;
  venue?: {
    id: string;
    name: string;
    city: string;
    address: string;
  };
}

export interface BookingDto {
  id: string;
  userId: string;
  eventId: string;
  status: BookingStatus;
  totalMinor: number;
  currency: string;
  expiresAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  event?: BookingEventSummaryDto;
  items: BookingItemDto[];
}

export interface CreateBookingRequestDto {
  eventId: string;
  seatIds: string[];
}

export interface ListBookingsQueryDto {
  status?: BookingStatus;
  page?: number;
  limit?: number;
}
