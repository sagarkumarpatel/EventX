import {
  EventStatus as PrismaEventStatus,
  Prisma,
  SeatStatus as PrismaSeatStatus,
  type PrismaClient,
} from '../../generated/prisma';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors';
import type {
  ListEventSeatsQuery,
  PricingTierInput,
  PublishPricingOptions,
} from './inventory.schema';
import type {
  EventPricingTierRecord,
  EventSeatWithVenueSeatRecord,
  InventoryTx,
} from './inventory.types';

const venueSeatSummarySelect = {
  section: true,
  rowLabel: true,
  seatNumber: true,
  seatCategory: true,
} as const;

interface LockedEventSeatRow {
  id: string;
  status: PrismaSeatStatus;
}

export class InventoryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async findEventMeta(eventId: string): Promise<{
    id: string;
    organizerId: string;
    venueId: string;
    status: PrismaEventStatus;
  } | null> {
    return this.prisma.event.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        organizerId: true,
        venueId: true,
        status: true,
      },
    });
  }

  public async replacePricingTiers(
    eventId: string,
    tiers: PricingTierInput[],
  ): Promise<EventPricingTierRecord[]> {
    return this.prisma.$transaction(async (tx) => {
      await tx.eventPricingTier.deleteMany({ where: { eventId } });
      const created = await tx.eventPricingTier.createManyAndReturn({
        data: tiers.map((tier) => ({
          eventId,
          seatCategory: tier.seatCategory,
          priceMinor: tier.priceMinor,
          currency: tier.currency,
        })),
      });
      return [...created].sort((a, b) => a.seatCategory.localeCompare(b.seatCategory));
    });
  }

  public async getPricingTiers(eventId: string): Promise<EventPricingTierRecord[]> {
    return this.prisma.eventPricingTier.findMany({
      where: { eventId },
      orderBy: { seatCategory: 'asc' },
    });
  }

  public async initializeEventSeatsTx(
    tx: InventoryTx,
    params: {
      eventId: string;
      venueId: string;
      pricingOptions?: PublishPricingOptions;
    },
  ): Promise<number> {
    const venueSeats = await tx.venueSeat.findMany({
      where: { venueId: params.venueId },
      select: {
        id: true,
        seatCategory: true,
      },
    });

    if (venueSeats.length === 0) {
      throw new BadRequestError(
        'Venue must have at least one configured seat before publishing the event',
      );
    }

    if (params.pricingOptions?.tiers && params.pricingOptions.tiers.length > 0) {
      await tx.eventPricingTier.deleteMany({ where: { eventId: params.eventId } });
      await tx.eventPricingTier.createMany({
        data: params.pricingOptions.tiers.map((tier) => ({
          eventId: params.eventId,
          seatCategory: tier.seatCategory,
          priceMinor: tier.priceMinor,
          currency: tier.currency,
        })),
      });
    }

    const existingTiers = await tx.eventPricingTier.findMany({
      where: { eventId: params.eventId },
    });

    const tierByCategory = new Map<string, { priceMinor: number; currency: string }>();
    for (const tier of existingTiers) {
      tierByCategory.set(tier.seatCategory.toUpperCase(), {
        priceMinor: tier.priceMinor,
        currency: tier.currency,
      });
    }

    const fallbackPricing =
      params.pricingOptions?.defaultPriceMinor !== undefined &&
      params.pricingOptions?.currency !== undefined
        ? {
            priceMinor: params.pricingOptions.defaultPriceMinor,
            currency: params.pricingOptions.currency,
          }
        : null;

    const missingCategories = new Set<string>();
    const seatRows: Prisma.EventSeatCreateManyInput[] = [];

    for (const seat of venueSeats) {
      const matched = tierByCategory.get(seat.seatCategory.toUpperCase()) ?? fallbackPricing;
      if (!matched) {
        missingCategories.add(seat.seatCategory);
        continue;
      }

      seatRows.push({
        eventId: params.eventId,
        venueSeatId: seat.id,
        status: PrismaSeatStatus.AVAILABLE,
        priceMinor: matched.priceMinor,
        currency: matched.currency,
      });
    }

    if (missingCategories.size > 0) {
      const sorted = Array.from(missingCategories).sort().join(', ');
      throw new BadRequestError(
        `Missing ticket pricing for seat category(ies): ${sorted}. Configure pricing tiers before publishing.`,
      );
    }

    // Materialize fallback tiers into event_pricing_tiers if none existed yet
    if (existingTiers.length === 0 && fallbackPricing) {
      const uniqueCategories = Array.from(new Set(venueSeats.map((s) => s.seatCategory)));
      await tx.eventPricingTier.createMany({
        data: uniqueCategories.map((seatCategory) => ({
          eventId: params.eventId,
          seatCategory,
          priceMinor: fallbackPricing.priceMinor,
          currency: fallbackPricing.currency,
        })),
      });
    }

    try {
      const result = await tx.eventSeat.createMany({
        data: seatRows,
      });
      return result.count;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictError('Seat inventory already exists for this event');
      }
      throw err;
    }
  }

  public async getEventSeatsAndSummary(
    eventId: string,
    query: ListEventSeatsQuery,
  ): Promise<{
    pricingTiers: EventPricingTierRecord[];
    seats: EventSeatWithVenueSeatRecord[];
    counts: Record<PrismaSeatStatus, number>;
  }> {
    const where: Prisma.EventSeatWhereInput = {
      eventId,
      ...(query.status ? { status: query.status as unknown as PrismaSeatStatus } : {}),
      ...(query.section
        ? { venueSeat: { section: { equals: query.section, mode: 'insensitive' } } }
        : {}),
    };

    const [pricingTiers, seats, groupedCounts] = await this.prisma.$transaction([
      this.prisma.eventPricingTier.findMany({
        where: { eventId },
        orderBy: { seatCategory: 'asc' },
      }),
      this.prisma.eventSeat.findMany({
        where,
        include: {
          venueSeat: { select: venueSeatSummarySelect },
        },
        orderBy: [
          { venueSeat: { section: 'asc' } },
          { venueSeat: { rowLabel: 'asc' } },
          { venueSeat: { seatNumber: 'asc' } },
        ],
      }),
      this.prisma.eventSeat.groupBy({
        by: ['status'],
        where: { eventId },
        orderBy: { status: 'asc' },
        _count: { status: true },
      }),
    ]);

    const counts: Record<PrismaSeatStatus, number> = {
      AVAILABLE: 0,
      HELD: 0,
      BOOKED: 0,
      BLOCKED: 0,
    };

    for (const row of groupedCounts) {
      const countValue =
        typeof row._count === 'object' && row._count !== null ? (row._count.status ?? 0) : 0;
      counts[row.status] = countValue;
    }

    return { pricingTiers, seats, counts };
  }

  public async updateSeatStatusesAtomic(
    eventId: string,
    seatIds: string[],
    targetStatus: PrismaSeatStatus,
  ): Promise<EventSeatWithVenueSeatRecord[]> {
    const sortedIds = [...seatIds].sort();

    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<LockedEventSeatRow[]>`
        SELECT id, status
        FROM event_seats
        WHERE event_id = ${eventId}::uuid AND id = ANY(${sortedIds}::uuid[])
        ORDER BY id ASC
        FOR UPDATE
      `;

      if (locked.length !== sortedIds.length) {
        throw new NotFoundError('One or more event seats were not found for this event');
      }

      const immutableSeats = locked.filter(
        (seat) => seat.status === PrismaSeatStatus.HELD || seat.status === PrismaSeatStatus.BOOKED,
      );
      if (immutableSeats.length > 0) {
        throw new ConflictError('Cannot block or unblock seats that are currently HELD or BOOKED');
      }

      await tx.eventSeat.updateMany({
        where: {
          eventId,
          id: { in: sortedIds },
        },
        data: {
          status: targetStatus,
          version: { increment: 1 },
        },
      });

      return tx.eventSeat.findMany({
        where: {
          eventId,
          id: { in: sortedIds },
        },
        include: {
          venueSeat: { select: venueSeatSummarySelect },
        },
        orderBy: [
          { venueSeat: { section: 'asc' } },
          { venueSeat: { rowLabel: 'asc' } },
          { venueSeat: { seatNumber: 'asc' } },
        ],
      });
    });
  }
}
