import {
  EventCancellationRequestStatus,
  UserRole,
  type CacheLookupStatus,
  type EventCancellationRequestDto,
  type EventCancellationSummaryDto,
  type EventDto,
  type PaginationMeta,
  type PopularEventDto,
} from '@eventx/shared-types';
import type { Logger } from 'pino';
import {
  EventCancellationRequestStatus as PrismaCancellationRequestStatus,
  EventStatus as PrismaEventStatus,
} from '../../generated/prisma';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../shared/errors';
import type { AuthenticatedUser } from '../../types/express';
import type { PublishPricingOptions } from '../inventory/inventory.schema';
import type { InventoryService } from '../inventory/inventory.service';
import type { PaymentService } from '../payments/payment.service';
import type { EventCacheCoordinator } from './event-cache';
import type { EventRepository } from './event.repository';
import type {
  CreateEventInput,
  ListOrganizerEventsQuery,
  ListPopularEventsQuery,
  ListPublicEventsQuery,
  UpdateEventInput,
} from './event.schema';
import {
  generateEventSlug,
  toEventCancellationRequestDto,
  toEventDto,
  toPopularEventDto,
} from './event.types';

export class EventService {
  constructor(
    private readonly eventRepo: EventRepository,
    private readonly inventoryService?: InventoryService,
    private readonly eventCache?: EventCacheCoordinator,
    private readonly paymentService?: PaymentService,
    private readonly logger?: Logger,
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
    if (venue.ownerId !== actor.id) {
      throw new ForbiddenError('You can only create events at venues you own');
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
      if (venue.ownerId !== actor.id) {
        throw new ForbiddenError('You can only assign events to venues you own');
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

    await this.eventCache?.invalidateEvent(updated.id, updated.slug);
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

    await this.eventCache?.invalidateEvent(published.id, published.slug);
    return toEventDto(published);
  }

  private async processRefundTargets(
    eventId: string,
    actorId: string,
    refundTargets: Array<{
      paymentId: string;
      bookingId: string;
      providerPaymentId: string;
      amountMinor: number;
      currency: string;
    }>,
    cancelledPendingCount: number,
  ): Promise<EventCancellationSummaryDto> {
    let refundedCount = 0;
    let failedRefundCount = 0;

    if (this.paymentService && refundTargets.length > 0) {
      for (const target of refundTargets) {
        const outcome = await this.paymentService.processEventCancellationRefund({
          paymentId: target.paymentId,
          bookingId: target.bookingId,
          providerPaymentId: target.providerPaymentId,
          amountMinor: target.amountMinor,
          currency: target.currency,
          actorId,
        });
        if (outcome === 'REFUNDED') {
          refundedCount += 1;
        } else {
          failedRefundCount += 1;
        }
      }
    } else if (refundTargets.length > 0) {
      this.logger?.info(
        { eventId, refundPendingCount: refundTargets.length },
        'PaymentService not attached; bookings remain in REFUND_PENDING',
      );
    }

    return {
      totalAffectedBookings: cancelledPendingCount + refundTargets.length,
      cancelledPendingCount,
      refundPendingCount: refundTargets.length - refundedCount,
      refundedCount,
      failedRefundCount,
    };
  }

  public async cancelEvent(actor: AuthenticatedUser, eventId: string): Promise<EventDto> {
    const result = await this.eventRepo.cancelEventAtomic({
      eventId,
      actorId: actor.id,
      isAdmin: actor.role === UserRole.ADMIN,
      requireZeroPaidBookings: actor.role !== UserRole.ADMIN,
    });

    await this.eventCache?.invalidateEvent(result.event.id, result.event.slug);

    const cancellationSummary = await this.processRefundTargets(
      eventId,
      actor.id,
      result.refundTargets,
      result.cancelledPendingCount,
    );

    return {
      ...toEventDto(result.event),
      cancellationSummary,
    };
  }

  public async requestCancellation(
    actor: AuthenticatedUser,
    eventId: string,
    reason: string,
  ): Promise<EventCancellationRequestDto> {
    const created = await this.eventRepo.submitCancellationRequest({
      eventId,
      actorId: actor.id,
      reason,
    });
    return toEventCancellationRequestDto(created);
  }

  public async listCancellationRequests(query: {
    status?: EventCancellationRequestStatus;
    page: number;
    limit: number;
  }): Promise<{ requests: EventCancellationRequestDto[]; meta: PaginationMeta }> {
    const { items, totalItems } = await this.eventRepo.listCancellationRequests({
      status: query.status as unknown as PrismaCancellationRequestStatus | undefined,
      page: query.page,
      limit: query.limit,
    });

    return {
      requests: items.map(toEventCancellationRequestDto),
      meta: {
        page: query.page,
        limit: query.limit,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / query.limit)),
      },
    };
  }

  public async reviewCancellationRequest(
    actor: AuthenticatedUser,
    requestId: string,
    input: { decision: 'APPROVED' | 'REJECTED'; adminNote?: string },
    ipAddress?: string,
  ): Promise<EventCancellationRequestDto & { cancellationSummary?: EventCancellationSummaryDto }> {
    const { request, cancellationResult } = await this.eventRepo.reviewCancellationRequest({
      requestId,
      adminId: actor.id,
      decision: input.decision,
      adminNote: input.adminNote,
      ipAddress,
    });

    let cancellationSummary: EventCancellationSummaryDto | undefined;
    if (cancellationResult) {
      await this.eventCache?.invalidateEvent(
        cancellationResult.event.id,
        cancellationResult.event.slug,
      );
      cancellationSummary = await this.processRefundTargets(
        cancellationResult.event.id,
        actor.id,
        cancellationResult.refundTargets,
        cancellationResult.cancelledPendingCount,
      );
    }

    return {
      ...toEventCancellationRequestDto(request),
      ...(cancellationSummary ? { cancellationSummary } : {}),
    };
  }

  public async listPublicEvents(query: ListPublicEventsQuery): Promise<{
    events: EventDto[];
    meta: PaginationMeta;
    cacheStatus: CacheLookupStatus;
  }> {
    if (this.eventCache) {
      const cached = await this.eventCache.getPublicEventsList({
        q: query.q ?? null,
        category: query.category ?? null,
        city: query.city ?? null,
        dateFrom: query.dateFrom ?? null,
        dateTo: query.dateTo ?? null,
        page: query.page,
        limit: query.limit,
      });
      if (cached.value) {
        return { ...cached.value, cacheStatus: cached.cacheStatus };
      }

      const { items, totalItems } = await this.eventRepo.listPublicPublished(query);
      const payload = {
        events: items.map(toEventDto),
        meta: {
          page: query.page,
          limit: query.limit,
          totalItems,
          totalPages: Math.max(1, Math.ceil(totalItems / query.limit)),
        },
      };
      await this.eventCache.setPublicEventsList(cached.key, payload);
      return { ...payload, cacheStatus: cached.cacheStatus };
    }

    const { items, totalItems } = await this.eventRepo.listPublicPublished(query);
    return {
      events: items.map(toEventDto),
      meta: {
        page: query.page,
        limit: query.limit,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / query.limit)),
      },
      cacheStatus: 'BYPASS',
    };
  }

  public async getPublicEvent(
    idOrSlug: string,
  ): Promise<{ event: EventDto; cacheStatus: CacheLookupStatus }> {
    if (this.eventCache) {
      const cached = await this.eventCache.getPublicEvent(idOrSlug);
      if (cached.value) {
        return { event: cached.value, cacheStatus: cached.cacheStatus };
      }

      const event = await this.eventRepo.findPublishedByIdOrSlug(idOrSlug);
      if (!event) {
        throw new NotFoundError('Event not found');
      }

      const dto = toEventDto(event);
      await this.eventCache.setPublicEvent(dto);
      return { event: dto, cacheStatus: cached.cacheStatus };
    }

    const event = await this.eventRepo.findPublishedByIdOrSlug(idOrSlug);
    if (!event) {
      throw new NotFoundError('Event not found');
    }
    return { event: toEventDto(event), cacheStatus: 'BYPASS' };
  }

  public async listPopularEvents(query: ListPopularEventsQuery): Promise<{
    events: PopularEventDto[];
    cacheStatus: CacheLookupStatus;
  }> {
    if (this.eventCache) {
      const cached = await this.eventCache.getPopularEvents(query.limit);
      if (cached.value) {
        return { events: cached.value, cacheStatus: cached.cacheStatus };
      }

      const rows = await this.eventRepo.listPopularPublished(query.limit);
      const dtos = rows.map((row) => toPopularEventDto(row.event, row.bookingCount));
      await this.eventCache.setPopularEvents(cached.key, dtos);
      return { events: dtos, cacheStatus: cached.cacheStatus };
    }

    const rows = await this.eventRepo.listPopularPublished(query.limit);
    return {
      events: rows.map((row) => toPopularEventDto(row.event, row.bookingCount)),
      cacheStatus: 'BYPASS',
    };
  }

  public async listOrganizerEvents(
    actor: AuthenticatedUser,
    query: ListOrganizerEventsQuery,
  ): Promise<{ events: EventDto[]; meta: PaginationMeta }> {
    const { items, totalItems } = await this.eventRepo.listByOrganizer({
      organizerId: actor.id,
      status: query.status as unknown as PrismaEventStatus | undefined,
      q: query.q,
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
