import { z } from 'zod';
import {
  BookingStatus as PrismaBookingStatus,
  EventCancellationRequestStatus as PrismaCancellationRequestStatus,
  EventStatus as PrismaEventStatus,
  PaymentStatus as PrismaPaymentStatus,
  Prisma,
  SeatStatus as PrismaSeatStatus,
  type PrismaClient,
} from '../../generated/prisma';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors';
import type { ListPublicEventsQuery } from './event.schema';
import {
  toEventCancellationRequestSummaryDto,
  type EventCancellationRequestRecord,
  type EventRecord,
} from './event.types';

const venueSummarySelect = {
  id: true,
  name: true,
  city: true,
  address: true,
  totalCapacity: true,
} as const;

const uuidSchema = z.string().uuid();

export interface LockedEventRow {
  id: string;
  organizer_id: string;
  venue_id: string;
  status: PrismaEventStatus;
  starts_at: Date;
  ends_at: Date;
}

export class EventRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async findVenueWithSeatCount(
    venueId: string,
  ): Promise<{ id: string; ownerId: string; seatCount: number } | null> {
    const venue = await this.prisma.venue.findUnique({
      where: { id: venueId },
      select: {
        id: true,
        ownerId: true,
        _count: { select: { seats: true } },
      },
    });

    if (!venue) {
      return null;
    }

    return {
      id: venue.id,
      ownerId: venue.ownerId,
      seatCount: venue._count.seats,
    };
  }

  public async createEvent(data: {
    organizerId: string;
    venueId: string;
    title: string;
    slug: string;
    description: string;
    category: string;
    imageUrl: string | null;
    startsAt: Date;
    endsAt: Date;
  }): Promise<EventRecord> {
    return this.prisma.event.create({
      data: {
        organizerId: data.organizerId,
        venueId: data.venueId,
        title: data.title,
        slug: data.slug,
        description: data.description,
        category: data.category,
        imageUrl: data.imageUrl,
        startsAt: data.startsAt,
        endsAt: data.endsAt,
      },
      include: {
        venue: { select: venueSummarySelect },
      },
    });
  }

  public async findById(id: string): Promise<EventRecord | null> {
    return this.prisma.event.findUnique({
      where: { id },
      include: {
        venue: { select: venueSummarySelect },
      },
    });
  }

  public async findPublishedByIdOrSlug(idOrSlug: string): Promise<EventRecord | null> {
    const isUuid = uuidSchema.safeParse(idOrSlug).success;
    return this.prisma.event.findFirst({
      where: {
        archivedAt: null,
        ...(isUuid ? { id: idOrSlug } : { slug: idOrSlug }),
        status: PrismaEventStatus.PUBLISHED,
      },
      include: {
        venue: { select: venueSummarySelect },
      },
    });
  }

  public async updateEvent(
    id: string,
    data: {
      venueId?: string;
      title?: string;
      description?: string;
      category?: string;
      imageUrl?: string | null;
      startsAt?: Date;
      endsAt?: Date;
    },
  ): Promise<EventRecord> {
    return this.prisma.event.update({
      where: { id },
      data,
      include: {
        venue: { select: venueSummarySelect },
      },
    });
  }

  public async updateStatus(id: string, status: PrismaEventStatus): Promise<EventRecord> {
    return this.prisma.event.update({
      where: { id },
      data: { status },
      include: {
        venue: { select: venueSummarySelect },
      },
    });
  }

  public async runPublishTransaction(
    eventId: string,
    onLocked: (tx: Prisma.TransactionClient, locked: LockedEventRow) => Promise<void>,
  ): Promise<EventRecord | null> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedEventRow[]>`
        SELECT id, organizer_id, venue_id, status, starts_at, ends_at
        FROM events
        WHERE id = ${eventId}::uuid
        FOR UPDATE
      `;

      const locked = rows[0];
      if (!locked) {
        return null;
      }

      await onLocked(tx, locked);

      return tx.event.update({
        where: { id: eventId },
        data: { status: PrismaEventStatus.PUBLISHED },
        include: {
          venue: { select: venueSummarySelect },
        },
      });
    });
  }

  private async executeCancellationInTx(
    tx: Prisma.TransactionClient,
    params: {
      eventId: string;
      actorId: string;
      isAdmin: boolean;
      requireZeroPaidBookings: boolean;
    },
  ): Promise<{
    event: EventRecord;
    cancelledPendingCount: number;
    refundTargets: Array<{
      paymentId: string;
      bookingId: string;
      providerPaymentId: string;
      amountMinor: number;
      currency: string;
    }>;
  }> {
    const rows = await tx.$queryRaw<LockedEventRow[]>`
      SELECT id, organizer_id, venue_id, status, starts_at, ends_at
      FROM events
      WHERE id = ${params.eventId}::uuid
      FOR UPDATE
    `;

    const locked = rows[0];
    if (!locked) {
      throw new NotFoundError('Event not found');
    }

    if (!params.isAdmin && locked.organizer_id !== params.actorId) {
      throw new ForbiddenError('You do not have permission to manage this event');
    }

    if (locked.status === PrismaEventStatus.CANCELLED) {
      throw new BadRequestError('Event is already cancelled');
    }

    const confirmedPaidCount = await tx.booking.count({
      where: {
        eventId: params.eventId,
        status: PrismaBookingStatus.CONFIRMED,
        payments: { some: { status: PrismaPaymentStatus.SUCCEEDED } },
      },
    });

    if (params.requireZeroPaidBookings && confirmedPaidCount > 0) {
      throw new ConflictError(
        'This event has confirmed paid bookings and requires Admin approval to cancel. Please submit a cancellation request with a reason.',
      );
    }

    const now = new Date();
    const updatedEvent = await tx.event.update({
      where: { id: params.eventId },
      data: { status: PrismaEventStatus.CANCELLED },
      include: {
        venue: { select: venueSummarySelect },
      },
    });

    const pendingBookings = await tx.booking.findMany({
      where: {
        eventId: params.eventId,
        status: PrismaBookingStatus.PENDING_PAYMENT,
      },
      select: { id: true },
    });

    if (pendingBookings.length > 0) {
      const pendingIds = pendingBookings.map((b) => b.id);
      await tx.booking.updateMany({
        where: { id: { in: pendingIds } },
        data: {
          status: PrismaBookingStatus.CANCELLED,
          cancelledAt: now,
        },
      });

      await tx.eventSeat.updateMany({
        where: {
          eventId: params.eventId,
          heldByBookingId: { in: pendingIds },
          status: PrismaSeatStatus.HELD,
        },
        data: {
          status: PrismaSeatStatus.AVAILABLE,
          heldByBookingId: null,
          holdExpiresAt: null,
          version: { increment: 1 },
        },
      });
    }

    const confirmedBookings = await tx.booking.findMany({
      where: {
        eventId: params.eventId,
        status: PrismaBookingStatus.CONFIRMED,
      },
      include: {
        payments: {
          where: { status: PrismaPaymentStatus.SUCCEEDED },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    const refundTargets: Array<{
      paymentId: string;
      bookingId: string;
      providerPaymentId: string;
      amountMinor: number;
      currency: string;
    }> = [];

    if (confirmedBookings.length > 0) {
      const confirmedIds = confirmedBookings.map((b) => b.id);
      await tx.booking.updateMany({
        where: { id: { in: confirmedIds } },
        data: {
          status: PrismaBookingStatus.REFUND_PENDING,
          cancelledAt: now,
        },
      });

      for (const booking of confirmedBookings) {
        const succeededPayment = booking.payments[0];
        if (succeededPayment) {
          await tx.payment.update({
            where: { id: succeededPayment.id },
            data: { status: PrismaPaymentStatus.REFUND_PENDING },
          });

          refundTargets.push({
            paymentId: succeededPayment.id,
            bookingId: booking.id,
            providerPaymentId: succeededPayment.providerPaymentId ?? succeededPayment.id,
            amountMinor: succeededPayment.amountMinor,
            currency: succeededPayment.currency,
          });
        }

        await tx.outboxEvent.create({
          data: {
            aggregateType: 'BOOKING',
            aggregateId: booking.id,
            eventType: 'event.cancelled',
            routingKey: 'event.cancelled',
            payload: {
              bookingId: booking.id,
              userId: booking.userId,
              eventId: params.eventId,
              amountMinor: booking.totalMinor,
              currency: booking.currency,
              refundStatus: 'REFUND_PENDING',
            },
          },
        });
      }
    }

    await tx.auditLog.create({
      data: {
        actorId: params.actorId,
        action: 'EVENT_CANCELLED',
        targetType: 'EVENT',
        targetId: params.eventId,
        metadata: {
          eventId: params.eventId,
          cancelledPendingCount: pendingBookings.length,
          refundPendingCount: confirmedBookings.length,
        },
      },
    });

    return {
      event: updatedEvent,
      cancelledPendingCount: pendingBookings.length,
      refundTargets,
    };
  }

  public async cancelEventAtomic(params: {
    eventId: string;
    actorId: string;
    isAdmin: boolean;
    requireZeroPaidBookings?: boolean;
  }): Promise<{
    event: EventRecord;
    cancelledPendingCount: number;
    refundTargets: Array<{
      paymentId: string;
      bookingId: string;
      providerPaymentId: string;
      amountMinor: number;
      currency: string;
    }>;
  }> {
    return this.prisma.$transaction((tx) =>
      this.executeCancellationInTx(tx, {
        eventId: params.eventId,
        actorId: params.actorId,
        isAdmin: params.isAdmin,
        requireZeroPaidBookings: params.requireZeroPaidBookings ?? !params.isAdmin,
      }),
    );
  }

  public async submitCancellationRequest(params: {
    eventId: string;
    actorId: string;
    reason: string;
  }): Promise<EventCancellationRequestRecord> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedEventRow[]>`
        SELECT id, organizer_id, venue_id, status, starts_at, ends_at
        FROM events
        WHERE id = ${params.eventId}::uuid
        FOR UPDATE
      `;
      const locked = rows[0];
      if (!locked) {
        throw new NotFoundError('Event not found');
      }
      if (locked.organizer_id !== params.actorId) {
        throw new ForbiddenError(
          'You do not have permission to request cancellation for this event',
        );
      }
      if (locked.status === PrismaEventStatus.CANCELLED) {
        throw new BadRequestError('Event is already cancelled');
      }

      const existingPending = await tx.eventCancellationRequest.findFirst({
        where: {
          eventId: params.eventId,
          status: PrismaCancellationRequestStatus.PENDING,
        },
      });
      if (existingPending) {
        throw new ConflictError(
          'A cancellation request is already pending Admin review for this event.',
        );
      }

      const created = await tx.eventCancellationRequest.create({
        data: {
          eventId: params.eventId,
          requestedById: params.actorId,
          reason: params.reason,
          status: PrismaCancellationRequestStatus.PENDING,
        },
        include: {
          event: { select: { id: true, title: true, slug: true, status: true, startsAt: true } },
          requestedBy: { select: { id: true, fullName: true, email: true } },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: params.actorId,
          action: 'EVENT_CANCELLATION_REQUESTED',
          targetType: 'EVENT_CANCELLATION_REQUEST',
          targetId: created.id,
          metadata: { eventId: params.eventId, reason: params.reason },
        },
      });

      return created;
    });
  }

  public async listCancellationRequests(params: {
    status?: PrismaCancellationRequestStatus;
    page: number;
    limit: number;
  }): Promise<{ items: EventCancellationRequestRecord[]; totalItems: number }> {
    const where: Prisma.EventCancellationRequestWhereInput = {
      ...(params.status ? { status: params.status } : {}),
    };
    const skip = (params.page - 1) * params.limit;

    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.eventCancellationRequest.findMany({
        where,
        include: {
          event: {
            select: {
              id: true,
              title: true,
              slug: true,
              status: true,
              startsAt: true,
              _count: {
                select: {
                  bookings: {
                    where: {
                      status: PrismaBookingStatus.CONFIRMED,
                      payments: { some: { status: PrismaPaymentStatus.SUCCEEDED } },
                    },
                  },
                },
              },
            },
          },
          requestedBy: { select: { id: true, fullName: true, email: true } },
        },
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        skip,
        take: params.limit,
      }),
      this.prisma.eventCancellationRequest.count({ where }),
    ]);

    const items: EventCancellationRequestRecord[] = rows.map((row) => ({
      ...row,
      confirmedPaidBookingsCount: row.event._count.bookings,
      event: {
        id: row.event.id,
        title: row.event.title,
        slug: row.event.slug,
        status: row.event.status,
        startsAt: row.event.startsAt,
      },
    }));

    return { items, totalItems };
  }

  public async reviewCancellationRequest(params: {
    requestId: string;
    adminId: string;
    decision: 'APPROVED' | 'REJECTED';
    adminNote?: string;
    ipAddress?: string;
  }): Promise<{
    request: EventCancellationRequestRecord;
    cancellationResult: {
      event: EventRecord;
      cancelledPendingCount: number;
      refundTargets: Array<{
        paymentId: string;
        bookingId: string;
        providerPaymentId: string;
        amountMinor: number;
        currency: string;
      }>;
    } | null;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<
        Array<{ id: string; event_id: string; status: PrismaCancellationRequestStatus }>
      >`
        SELECT id, event_id, status
        FROM event_cancellation_requests
        WHERE id = ${params.requestId}::uuid
        FOR UPDATE
      `;

      const lockedReq = lockedRows[0];
      if (!lockedReq) {
        throw new NotFoundError('Cancellation request not found');
      }

      if (lockedReq.status !== PrismaCancellationRequestStatus.PENDING) {
        throw new ConflictError(
          `Cancellation request has already been ${lockedReq.status.toLowerCase()}`,
        );
      }

      const now = new Date();
      const targetStatus =
        params.decision === 'APPROVED'
          ? PrismaCancellationRequestStatus.APPROVED
          : PrismaCancellationRequestStatus.REJECTED;

      const updatedRequest = await tx.eventCancellationRequest.update({
        where: { id: params.requestId },
        data: {
          status: targetStatus,
          reviewedById: params.adminId,
          reviewedAt: now,
          adminNote: params.adminNote?.trim() || null,
        },
        include: {
          event: { select: { id: true, title: true, slug: true, status: true, startsAt: true } },
          requestedBy: { select: { id: true, fullName: true, email: true } },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: params.adminId,
          action:
            params.decision === 'APPROVED'
              ? 'EVENT_CANCELLATION_REQUEST_APPROVED'
              : 'EVENT_CANCELLATION_REQUEST_REJECTED',
          targetType: 'EVENT_CANCELLATION_REQUEST',
          targetId: params.requestId,
          ipAddress: params.ipAddress ?? null,
          metadata: {
            eventId: lockedReq.event_id,
            decision: params.decision,
            adminNote: params.adminNote ?? null,
          },
        },
      });

      if (params.decision === 'REJECTED') {
        return { request: updatedRequest, cancellationResult: null };
      }

      const cancellationResult = await this.executeCancellationInTx(tx, {
        eventId: lockedReq.event_id,
        actorId: params.adminId,
        isAdmin: true,
        requireZeroPaidBookings: false,
      });

      return {
        request: {
          ...updatedRequest,
          event: {
            ...updatedRequest.event,
            status: cancellationResult.event.status,
          },
        },
        cancellationResult,
      };
    });
  }

  public async listPublicPublished(
    query: ListPublicEventsQuery,
  ): Promise<{ items: EventRecord[]; totalItems: number }> {
    const where: Prisma.EventWhereInput = {
      status: PrismaEventStatus.PUBLISHED,
      archivedAt: null,
      ...(query.category ? { category: { equals: query.category, mode: 'insensitive' } } : {}),
      ...(query.city ? { venue: { city: { contains: query.city, mode: 'insensitive' } } } : {}),
      ...(query.dateFrom || query.dateTo
        ? {
            startsAt: {
              ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
              ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}),
            },
          }
        : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' } },
              { description: { contains: query.q, mode: 'insensitive' } },
              { category: { contains: query.q, mode: 'insensitive' } },
              { venue: { name: { contains: query.q, mode: 'insensitive' } } },
              { venue: { city: { contains: query.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const items = await this.prisma.event.findMany({
      where,
      include: {
        venue: { select: venueSummarySelect },
      },
      orderBy: { startsAt: 'asc' },
      skip,
      take: query.limit,
    });

    const totalItems = await this.resolvePaginatedTotal(
      where,
      items.length,
      query.page,
      query.limit,
    );
    return { items, totalItems };
  }

  public async listByOrganizer(params: {
    organizerId: string;
    status?: PrismaEventStatus;
    q?: string;
    page: number;
    limit: number;
  }): Promise<{ items: EventRecord[]; totalItems: number }> {
    const search = params.q?.trim();
    const where: Prisma.EventWhereInput = {
      organizerId: params.organizerId,
      archivedAt: null,
      ...(params.status ? { status: params.status } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { category: { contains: search, mode: 'insensitive' } },
              { venue: { name: { contains: search, mode: 'insensitive' } } },
              { venue: { city: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const skip = (params.page - 1) * params.limit;
    const rows = await this.prisma.event.findMany({
      where,
      include: {
        venue: { select: venueSummarySelect },
        _count: {
          select: {
            bookings: {
              where: {
                status: PrismaBookingStatus.CONFIRMED,
                payments: { some: { status: PrismaPaymentStatus.SUCCEEDED } },
              },
            },
          },
        },
        cancellationRequests: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: params.limit,
    });

    const items: EventRecord[] = rows.map((row) => ({
      ...row,
      confirmedPaidBookingsCount: row._count.bookings,
      latestCancellationRequest: row.cancellationRequests[0]
        ? toEventCancellationRequestSummaryDto(row.cancellationRequests[0])
        : null,
    }));

    const totalItems = await this.resolvePaginatedTotal(
      where,
      items.length,
      params.page,
      params.limit,
    );
    return { items, totalItems };
  }

  private async resolvePaginatedTotal(
    where: Prisma.EventWhereInput,
    returnedCount: number,
    page: number,
    limit: number,
  ): Promise<number> {
    if (returnedCount < limit && (returnedCount > 0 || page === 1)) {
      return (page - 1) * limit + returnedCount;
    }
    return this.prisma.event.count({ where });
  }

  public async listPopularPublished(
    limit: number,
  ): Promise<Array<{ event: EventRecord; bookingCount: number }>> {
    const safeLimit = Math.max(1, Math.min(limit, 20));
    const ranked = await this.prisma.$queryRaw<Array<{ id: string; booking_count: number }>>`
      SELECT
        e.id,
        COUNT(b.id)::int AS booking_count
      FROM events e
      LEFT JOIN bookings b
        ON b.event_id = e.id
        AND b.status IN ('CONFIRMED'::"BookingStatus", 'PENDING_PAYMENT'::"BookingStatus")
      WHERE e.status = 'PUBLISHED'::"EventStatus"
        AND e.ends_at > NOW()
      GROUP BY e.id
      ORDER BY booking_count DESC, e.starts_at ASC
      LIMIT ${safeLimit}
    `;

    if (ranked.length === 0) {
      return [];
    }

    const events = await this.prisma.event.findMany({
      where: {
        id: { in: ranked.map((r) => r.id) },
      },
      include: {
        venue: { select: venueSummarySelect },
      },
    });

    const byId = new Map(events.map((evt) => [evt.id, evt]));
    const results: Array<{ event: EventRecord; bookingCount: number }> = [];
    for (const row of ranked) {
      const evt = byId.get(row.id);
      if (evt) {
        results.push({ event: evt, bookingCount: row.booking_count });
      }
    }
    return results;
  }
}
