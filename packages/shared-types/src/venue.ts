export interface VenueSeatDto {
  id: string;
  venueId: string;
  section: string;
  rowLabel: string;
  seatNumber: string;
  seatCategory: string;
  createdAt: string;
}

export interface VenueDto {
  id: string;
  ownerId: string;
  name: string;
  city: string;
  address: string;
  totalCapacity: number;
  seatCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface VenueWithSeatsDto extends VenueDto {
  seats: VenueSeatDto[];
}

export interface CreateVenueRequestDto {
  name: string;
  city: string;
  address: string;
  totalCapacity: number;
}

export interface UpdateVenueRequestDto {
  name?: string;
  city?: string;
  address?: string;
  totalCapacity?: number;
}

export interface CreateVenueSeatInput {
  section: string;
  rowLabel: string;
  seatNumber: string;
  seatCategory: string;
}

export interface CreateVenueSeatsRequestDto {
  seats: CreateVenueSeatInput[];
}
