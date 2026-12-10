import type { SeatStatus } from './enums';

export interface EventPricingTierDto {
  id: string;
  eventId: string;
  seatCategory: string;
  priceMinor: number;
  currency: string;
  createdAt: string;
  updatedAt: string;
}

export interface PricingTierInputDto {
  seatCategory: string;
  priceMinor: number;
  currency: string;
}

export interface SetEventPricingRequestDto {
  tiers: PricingTierInputDto[];
}

export interface EventSeatDto {
  id: string;
  eventId: string;
  venueSeatId: string;
  section: string;
  rowLabel: string;
  seatNumber: string;
  seatCategory: string;
  status: SeatStatus;
  priceMinor: number;
  currency: string;
  holdExpiresAt: string | null;
  updatedAt: string;
}

export interface EventSeatAvailabilitySummaryDto {
  total: number;
  available: number;
  held: number;
  booked: number;
  blocked: number;
}

export interface EventSeatsAvailabilityResponseDto {
  eventId: string;
  summary: EventSeatAvailabilitySummaryDto;
  pricingTiers: EventPricingTierDto[];
  seats: EventSeatDto[];
}

export interface UpdateEventSeatStatusRequestDto {
  seatIds: string[];
  status: SeatStatus.AVAILABLE | SeatStatus.BLOCKED;
}
