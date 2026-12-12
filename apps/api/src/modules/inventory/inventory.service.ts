import {
  SeatStatus,
  UserRole,
  type EventPricingTierDto,
  type EventSeatDto,
  type EventSeatsAvailabilityResponseDto,
} from '@eventx/shared-types';
import {
  EventStatus as PrismaEventStatus,
  SeatStatus as PrismaSeatStatus,
} from '../../generated/prisma';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors';
import type { AuthenticatedUser } from '../../types/express';
import type { InventoryRepository } from './inventory.repository';
import type {
  ListEventSeatsQuery,
  PublishPricingOptions,
  SetEventPricingInput,
  UpdateSeatStatusInput,
} from './inventory.schema';
import { toEventPricingTierDto, toEventSeatDto, type InventoryTx } from './inventory.types';

export class InventoryService {
  constructor(private readonly inventoryRepo: InventoryRepository) {}

  private assertCanManageEvent(organizerId: string, actor: AuthenticatedUser): void {
    if (actor.role === UserRole.ADMIN || organizerId === actor.id) {
      return;
    }
    throw new ForbiddenError('You do not have permission to manage inventory for this event');
  }

  public async setEventPricing(
    actor: AuthenticatedUser,
    eventId: string,
    input: SetEventPricingInput,
  ): Promise<EventPricingTierDto[]> {
    const event = await this.inventoryRepo.findEventMeta(eventId);
    if (!event) {
      throw new NotFoundError('Event not found');
    }

    this.assertCanManageEvent(event.organizerId, actor);

    if (event.status !== PrismaEventStatus.DRAFT) {
      throw new BadRequestError('Pricing tiers can only be modified while the event is DRAFT');
    }

    const seenCategories = new Set<string>();
    for (const tier of input.tiers) {
      const normalized = tier.seatCategory.toUpperCase();
      if (seenCategories.has(normalized)) {
        throw new ConflictError(`Duplicate pricing tier for seat category "${tier.seatCategory}"`);
      }
      seenCategories.add(normalized);
    }

    const created = await this.inventoryRepo.replacePricingTiers(eventId, input.tiers);
    return created.map(toEventPricingTierDto);
  }

  public async getEventPricing(
    eventId: string,
    actor?: AuthenticatedUser,
  ): Promise<EventPricingTierDto[]> {
    const event = await this.inventoryRepo.findEventMeta(eventId);
    if (!event) {
      throw new NotFoundError('Event not found');
    }

    const canSeeNonPublished =
      actor && (actor.role === UserRole.ADMIN || event.organizerId === actor.id);
    if (event.status !== PrismaEventStatus.PUBLISHED && !canSeeNonPublished) {
      throw new NotFoundError('Event not found');
    }

    const tiers = await this.inventoryRepo.getPricingTiers(eventId);
    return tiers.map(toEventPricingTierDto);
  }

  public async initializeForEventTx(
    tx: InventoryTx,
    params: {
      eventId: string;
      venueId: string;
      pricingOptions?: PublishPricingOptions;
    },
  ): Promise<number> {
    if (params.pricingOptions?.tiers) {
      const seen = new Set<string>();
      for (const tier of params.pricingOptions.tiers) {
        const normalized = tier.seatCategory.toUpperCase();
        if (seen.has(normalized)) {
          throw new ConflictError(
            `Duplicate pricing tier for seat category "${tier.seatCategory}"`,
          );
        }
        seen.add(normalized);
      }
    }

    return this.inventoryRepo.initializeEventSeatsTx(tx, params);
  }

  public async getEventSeats(
    eventId: string,
    query: ListEventSeatsQuery,
    actor?: AuthenticatedUser,
  ): Promise<EventSeatsAvailabilityResponseDto> {
    const event = await this.inventoryRepo.findEventMeta(eventId);
    if (!event) {
      throw new NotFoundError('Event not found');
    }

    const canSeeNonPublished =
      actor && (actor.role === UserRole.ADMIN || event.organizerId === actor.id);
    if (event.status !== PrismaEventStatus.PUBLISHED && !canSeeNonPublished) {
      throw new NotFoundError('Event not found');
    }

    const { pricingTiers, seats, counts } = await this.inventoryRepo.getEventSeatsAndSummary(
      eventId,
      query,
    );

    const total = counts.AVAILABLE + counts.HELD + counts.BOOKED + counts.BLOCKED;
    const mappedSeats = seats.map((seat) => {
      const dto = toEventSeatDto(seat);
      if (!canSeeNonPublished) {
        return {
          ...dto,
          status: dto.status === SeatStatus.HELD ? SeatStatus.BLOCKED : dto.status,
          holdExpiresAt: null,
        };
      }
      return dto;
    });

    return {
      eventId,
      summary: canSeeNonPublished
        ? {
            total,
            available: counts.AVAILABLE,
            held: counts.HELD,
            booked: counts.BOOKED,
            blocked: counts.BLOCKED,
          }
        : {
            total,
            available: counts.AVAILABLE,
            held: 0,
            booked: counts.BOOKED,
            blocked: counts.HELD + counts.BLOCKED,
          },
      pricingTiers: pricingTiers.map(toEventPricingTierDto),
      seats: mappedSeats,
    };
  }

  public async updateSeatStatus(
    actor: AuthenticatedUser,
    eventId: string,
    input: UpdateSeatStatusInput,
  ): Promise<EventSeatDto[]> {
    const event = await this.inventoryRepo.findEventMeta(eventId);
    if (!event) {
      throw new NotFoundError('Event not found');
    }

    this.assertCanManageEvent(event.organizerId, actor);

    if (event.status !== PrismaEventStatus.PUBLISHED) {
      throw new BadRequestError('Seat statuses can only be modified on PUBLISHED events');
    }

    const uniqueSeatIds = Array.from(new Set(input.seatIds));
    const targetStatus =
      input.status === SeatStatus.BLOCKED ? PrismaSeatStatus.BLOCKED : PrismaSeatStatus.AVAILABLE;

    const updated = await this.inventoryRepo.updateSeatStatusesAtomic(
      eventId,
      uniqueSeatIds,
      targetStatus,
    );
    return updated.map(toEventSeatDto);
  }
}
