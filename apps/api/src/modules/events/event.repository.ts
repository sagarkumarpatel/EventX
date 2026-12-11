import { z } from 'zod';
import {
  EventStatus as PrismaEventStatus,
  Prisma,
  type PrismaClient,
} from '../../generated/prisma';
import type { ListPublicEventsQuery } from './event.schema';
import type { EventRecord } from './event.types';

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

  public async listPublicPublished(
    query: ListPublicEventsQuery,
  ): Promise<{ items: EventRecord[]; totalItems: number }> {
    const where: Prisma.EventWhereInput = {
      status: PrismaEventStatus.PUBLISHED,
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
    page: number;
    limit: number;
  }): Promise<{ items: EventRecord[]; totalItems: number }> {
    const where: Prisma.EventWhereInput = {
      organizerId: params.organizerId,
      ...(params.status ? { status: params.status } : {}),
    };

    const skip = (params.page - 1) * params.limit;
    const items = await this.prisma.event.findMany({
      where,
      include: {
        venue: { select: venueSummarySelect },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: params.limit,
    });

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
