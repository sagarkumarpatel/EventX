import { SeatStatus, type EventPricingTierDto, type EventSeatDto } from '@eventx/shared-types';
import type { Prisma, SeatStatus as PrismaSeatStatus } from '../../generated/prisma';

export type InventoryTx = Prisma.TransactionClient;

export interface EventPricingTierRecord {
  id: string;
  eventId: string;
  seatCategory: string;
  priceMinor: number;
  currency: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface EventSeatWithVenueSeatRecord {
  id: string;
  eventId: string;
  venueSeatId: string;
  status: PrismaSeatStatus;
  priceMinor: number;
  currency: string;
  heldByBookingId: string | null;
  holdExpiresAt: Date | null;
  version: number;
  updatedAt: Date;
  venueSeat: {
    section: string;
    rowLabel: string;
    seatNumber: string;
    seatCategory: string;
  };
}

export function toEventPricingTierDto(tier: EventPricingTierRecord): EventPricingTierDto {
  return {
    id: tier.id,
    eventId: tier.eventId,
    seatCategory: tier.seatCategory,
    priceMinor: tier.priceMinor,
    currency: tier.currency,
    createdAt: tier.createdAt.toISOString(),
    updatedAt: tier.updatedAt.toISOString(),
  };
}

export function toEventSeatDto(seat: EventSeatWithVenueSeatRecord): EventSeatDto {
  return {
    id: seat.id,
    eventId: seat.eventId,
    venueSeatId: seat.venueSeatId,
    section: seat.venueSeat.section,
    rowLabel: seat.venueSeat.rowLabel,
    seatNumber: seat.venueSeat.seatNumber,
    seatCategory: seat.venueSeat.seatCategory,
    status: seat.status as unknown as SeatStatus,
    priceMinor: seat.priceMinor,
    currency: seat.currency,
    holdExpiresAt: seat.holdExpiresAt ? seat.holdExpiresAt.toISOString() : null,
    updatedAt: seat.updatedAt.toISOString(),
  };
}
