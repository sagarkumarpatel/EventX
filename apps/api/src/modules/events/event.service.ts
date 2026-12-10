import { UserRole, type EventDto, type PaginationMeta } from '@eventx/shared-types';
import { EventStatus as PrismaEventStatus } from '../../generated/prisma';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../shared/errors';
import type { AuthenticatedUser } from '../../types/express';
import type { PublishPricingOptions } from '../inventory/inventory.schema';
import type { InventoryService } from '../inventory/inventory.service';
import type { EventRepository } from './event.repository';
import type {
  CreateEventInput,
  ListOrganizerEventsQuery,
  ListPublicEventsQuery,
  UpdateEventInput,
} from './event.schema';
import { generateEventSlug, toEventDto } from './event.types';

export class EventService {
  constructor(
    private readonly eventRepo: EventRepository,
    private readonly inventoryService?: InventoryService,
  ) {}

  private assertCanManageEvent(organizerId: string, actor: AuthenticatedUser): void {
    if (actor.role === UserRole.ADMIN || organizerId === actor.id) {
      return;
    }
    throw new ForbiddenError('You do not have permission to manage this event');
  }

  public async createEvent(actor: AuthenticatedUser, input: CreateEventInput): Promise<EventDto> {
    const venue = await this.eventRepo.findVenueWithSeatCount(input.venueId);
    if (!venue) {
      throw new NotFoundError('Referenced venue not found');
    }

    const event = await this.eventRepo.createEvent({
      organizerId: actor.id,
      venueId: input.venueId,
      title: input.title,
      slug: generateEventSlug(input.title),
      description: input.description,
      category: input.category,
      imageUrl: input.imageUrl ?? null,
      startsAt: new Date(input.startsAt),
      endsAt: new Date(input.endsAt),
    });

    return toEventDto(event);
  }

  public async updateEvent(
    actor: AuthenticatedUser,
    eventId: string,
    input: UpdateEventInput,
  ): Promise<EventDto> {
    const existing = await this.eventRepo.findById(eventId);
    if (!existing) {
      throw new NotFoundError('Event not found');
    }

    this.assertCanManageEvent(existing.organizerId, actor);

    if (existing.status === PrismaEventStatus.CANCELLED) {
      throw new BadRequestError('Cancelled events cannot be modified');
    }

    if (
      input.venueId !== undefined &&
      input.venueId !== existing.venueId &&
      existing.status === PrismaEventStatus.PUBLISHED
    ) {
      throw new BadRequestError('Cannot change the venue of an already published event');
    }

    if (input.venueId !== undefined && input.venueId !== existing.venueId) {
      const venue = await this.eventRepo.findVenueWithSeatCount(input.venueId);
      if (!venue) {
        throw new NotFoundError('Referenced venue not found');
      }
    }

    const effectiveStartsAt =
      input.startsAt !== undefined ? new Date(input.startsAt) : existing.startsAt;
    const effectiveEndsAt = input.endsAt !== undefined ? new Date(input.endsAt) : existing.endsAt;

    if (effectiveEndsAt <= effectiveStartsAt) {
      throw new BadRequestError('endsAt must be after startsAt');
    }

    const updated = await this.eventRepo.updateEvent(eventId, {
      ...(input.venueId !== undefined ? { venueId: input.venueId } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl } : {}),
      ...(input.startsAt !== undefined ? { startsAt: effectiveStartsAt } : {}),
      ...(input.endsAt !== undefined ? { endsAt: effectiveEndsAt } : {}),
    });

    return toEventDto(updated);
  }

  public async publishEvent(
    actor: AuthenticatedUser,
    eventId: string,
    pricingOptions?: PublishPricingOptions,
  ): Promise<EventDto> {
    const published = await this.eventRepo.runPublishTransaction(eventId, async (tx, locked) => {
      this.assertCanManageEvent(locked.organizer_id, actor);

      if (locked.status !== PrismaEventStatus.DRAFT) {
        throw new BadRequestError(`Only DRAFT events can be published (current: ${locked.status})`);
      }

      const now = new Date();
      if (locked.starts_at <= now) {
        throw new BadRequestError('Cannot publish an event whose start time is in the past');
      }
      if (locked.ends_at <= locked.starts_at) {
        throw new BadRequestError('Event end time must be after start time');
      }

      if (this.inventoryService) {
        await this.inventoryService.initializeForEventTx(tx, {
          eventId: locked.id,
          venueId: locked.venue_id,
          pricingOptions,
        });
      } else {
        const seatCount = await tx.venueSeat.count({ where: { venueId: locked.venue_id } });
        if (seatCount < 1) {
          throw new BadRequestError(
            'Venue must have at least one configured seat before publishing the event',
          );
        }
      }
    });

    if (!published) {
      throw new NotFoundError('Event not found');
    }

    return toEventDto(published);
  }

  public async cancelEvent(actor: AuthenticatedUser, eventId: string): Promise<EventDto> {
    const existing = await this.eventRepo.findById(eventId);
    if (!existing) {
      throw new NotFoundError('Event not found');
    }

    this.assertCanManageEvent(existing.organizerId, actor);

    if (existing.status === PrismaEventStatus.CANCELLED) {
      throw new BadRequestError('Event is already cancelled');
    }

    const cancelled = await this.eventRepo.updateStatus(eventId, PrismaEventStatus.CANCELLED);
    return toEventDto(cancelled);
  }

  public async listPublicEvents(
    query: ListPublicEventsQuery,
  ): Promise<{ events: EventDto[]; meta: PaginationMeta }> {
    const { items, totalItems } = await this.eventRepo.listPublicPublished(query);
    return {
      events: items.map(toEventDto),
      meta: {
        page: query.page,
        limit: query.limit,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / query.limit)),
      },
    };
  }

  public async getPublicEvent(idOrSlug: string): Promise<EventDto> {
    const event = await this.eventRepo.findPublishedByIdOrSlug(idOrSlug);
    if (!event) {
      throw new NotFoundError('Event not found');
    }
    return toEventDto(event);
  }

  public async listOrganizerEvents(
    actor: AuthenticatedUser,
    query: ListOrganizerEventsQuery,
  ): Promise<{ events: EventDto[]; meta: PaginationMeta }> {
    const { items, totalItems } = await this.eventRepo.listByOrganizer({
      organizerId: actor.id,
      status: query.status as unknown as PrismaEventStatus | undefined,
      page: query.page,
      limit: query.limit,
    });

    return {
      events: items.map(toEventDto),
      meta: {
        page: query.page,
        limit: query.limit,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / query.limit)),
      },
    };
  }

  public async getManagedEvent(actor: AuthenticatedUser, eventId: string): Promise<EventDto> {
    const event = await this.eventRepo.findById(eventId);
    if (!event) {
      throw new NotFoundError('Event not found');
    }
    this.assertCanManageEvent(event.organizerId, actor);
    return toEventDto(event);
  }
}
