import type { VenueDto, VenueSeatDto, VenueWithSeatsDto } from '@eventx/shared-types';

export interface VenueSeatRecord {
  id: string;
  venueId: string;
  section: string;
  rowLabel: string;
  seatNumber: string;
  seatCategory: string;
  createdAt: Date;
}

export interface VenueRecord {
  id: string;
  ownerId: string;
  name: string;
  city: string;
  address: string;
  totalCapacity: number;
  createdAt: Date;
  updatedAt: Date;
  _count?: {
    seats: number;
  };
}

export interface VenueWithSeatsRecord extends VenueRecord {
  seats: VenueSeatRecord[];
}

export function toVenueSeatDto(seat: VenueSeatRecord): VenueSeatDto {
  return {
    id: seat.id,
    venueId: seat.venueId,
    section: seat.section,
    rowLabel: seat.rowLabel,
    seatNumber: seat.seatNumber,
    seatCategory: seat.seatCategory,
    createdAt: seat.createdAt.toISOString(),
  };
}

export function toVenueDto(venue: VenueRecord): VenueDto {
  return {
    id: venue.id,
    ownerId: venue.ownerId,
    name: venue.name,
    city: venue.city,
    address: venue.address,
    totalCapacity: venue.totalCapacity,
    ...(venue._count !== undefined ? { seatCount: venue._count.seats } : {}),
    createdAt: venue.createdAt.toISOString(),
    updatedAt: venue.updatedAt.toISOString(),
  };
}

export function toVenueWithSeatsDto(venue: VenueWithSeatsRecord): VenueWithSeatsDto {
  return {
    ...toVenueDto(venue),
    seatCount: venue.seats.length,
    seats: venue.seats.map(toVenueSeatDto),
  };
}
