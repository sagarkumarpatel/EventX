import {
  UserRole,
  type PaginationMeta,
  type VenueDto,
  type VenueSeatDto,
  type VenueWithSeatsDto,
} from '@eventx/shared-types';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors';
import type { AuthenticatedUser } from '../../types/express';
import type {
  AddVenueSeatsInput,
  CreateVenueInput,
  ListVenuesQuery,
  UpdateVenueInput,
} from './venue.schema';
import type { EventCacheCoordinator } from '../events/event-cache';
import type { VenueRepository } from './venue.repository';
import { toVenueDto, toVenueSeatDto, toVenueWithSeatsDto } from './venue.types';

export class VenueService {
  constructor(
    private readonly venueRepo: VenueRepository,
    private readonly eventCache?: EventCacheCoordinator,
  ) {}

  private assertCanManageVenue(ownerId: string, actor: AuthenticatedUser): void {
    if (actor.role === UserRole.ADMIN || ownerId === actor.id) {
      return;
    }
    throw new ForbiddenError('You do not have permission to manage this venue');
  }

  public async createVenue(actor: AuthenticatedUser, input: CreateVenueInput): Promise<VenueDto> {
    const venue = await this.venueRepo.createVenue(actor.id, input);
    return toVenueDto(venue);
  }

  public async getVenueById(venueId: string): Promise<VenueWithSeatsDto> {
    const venue = await this.venueRepo.findByIdWithSeats(venueId);
    if (!venue) {
      throw new NotFoundError('Venue not found');
    }
    return toVenueWithSeatsDto(venue);
  }

  public async listVenues(
    query: ListVenuesQuery,
    ownerId?: string,
  ): Promise<{ venues: VenueDto[]; meta: PaginationMeta }> {
    const { items, totalItems } = await this.venueRepo.listVenues({
      city: query.city,
      ownerId,
      page: query.page,
      limit: query.limit,
    });

    return {
      venues: items.map(toVenueDto),
      meta: {
        page: query.page,
        limit: query.limit,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / query.limit)),
      },
    };
  }

  public async updateVenue(
    actor: AuthenticatedUser,
    venueId: string,
    input: UpdateVenueInput,
  ): Promise<VenueDto> {
    const existing = await this.venueRepo.findById(venueId);
    if (!existing) {
      throw new NotFoundError('Venue not found');
    }

    this.assertCanManageVenue(existing.ownerId, actor);

    const existingSeatCount = existing._count?.seats ?? 0;
    if (input.totalCapacity !== undefined && input.totalCapacity < existingSeatCount) {
      throw new BadRequestError(
        `totalCapacity (${input.totalCapacity}) cannot be less than existing configured seats (${existingSeatCount})`,
      );
    }

    const updated = await this.venueRepo.updateVenue(venueId, input);
    if (this.eventCache) {
      const affectedEvents = await this.venueRepo.findEventKeysForVenue(venueId);
      await this.eventCache.invalidateVenueEvents(affectedEvents);
    }
    return toVenueDto(updated);
  }

  public async addSeats(
    actor: AuthenticatedUser,
    venueId: string,
    input: AddVenueSeatsInput,
  ): Promise<{ addedCount: number; seats: VenueSeatDto[] }> {
    const existing = await this.venueRepo.findById(venueId);
    if (!existing) {
      throw new NotFoundError('Venue not found');
    }

    this.assertCanManageVenue(existing.ownerId, actor);

    const seenKeys = new Set<string>();
    for (const seat of input.seats) {
      const compositeKey = `${seat.section}::${seat.rowLabel}::${seat.seatNumber}`;
      if (seenKeys.has(compositeKey)) {
        throw new ConflictError(
          `Duplicate seat in request payload: section "${seat.section}", row "${seat.rowLabel}", seat "${seat.seatNumber}"`,
        );
      }
      seenKeys.add(compositeKey);
    }

    const result = await this.venueRepo.addSeatsAtomic(venueId, input.seats);
    return {
      addedCount: result.addedCount,
      seats: result.seats.map(toVenueSeatDto),
    };
  }

  public async deleteVenue(
    actor: AuthenticatedUser,
    venueId: string,
  ): Promise<{ deletedId: string }> {
    const existing = await this.venueRepo.findById(venueId);
    if (!existing) {
      throw new NotFoundError('Venue not found');
    }

    this.assertCanManageVenue(existing.ownerId, actor);

    const eventCount = await this.venueRepo.countEventsForVenue(venueId);
    if (eventCount > 0) {
      throw new ConflictError(
        'Cannot delete this venue because one or more events are already linked to it.',
      );
    }

    await this.venueRepo.deleteVenue(venueId);
    return { deletedId: venueId };
  }
}
