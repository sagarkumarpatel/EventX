import { Prisma, type PrismaClient } from '../../generated/prisma';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors';
import type { CreateVenueInput, UpdateVenueInput, VenueSeatInput } from './venue.schema';
import type { VenueRecord, VenueSeatRecord, VenueWithSeatsRecord } from './venue.types';

interface LockedVenueRow {
  id: string;
  total_capacity: number;
}

export class VenueRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async createVenue(ownerId: string, input: CreateVenueInput): Promise<VenueRecord> {
    return this.prisma.venue.create({
      data: {
        ownerId,
        name: input.name,
        city: input.city,
        address: input.address,
        totalCapacity: input.totalCapacity,
      },
      include: {
        _count: { select: { seats: true } },
      },
    });
  }

  public async findById(id: string): Promise<VenueRecord | null> {
    return this.prisma.venue.findUnique({
      where: { id },
      include: {
        _count: { select: { seats: true } },
      },
    });
  }

  public async findByIdWithSeats(id: string): Promise<VenueWithSeatsRecord | null> {
    return this.prisma.venue.findUnique({
      where: { id },
      include: {
        seats: {
          orderBy: [{ section: 'asc' }, { rowLabel: 'asc' }, { seatNumber: 'asc' }],
        },
      },
    });
  }

  public async updateVenue(id: string, input: UpdateVenueInput): Promise<VenueRecord> {
    return this.prisma.venue.update({
      where: { id },
      data: input,
      include: {
        _count: { select: { seats: true } },
      },
    });
  }

  public async findEventKeysForVenue(
    venueId: string,
  ): Promise<Array<{ id: string; slug: string }>> {
    return this.prisma.event.findMany({
      where: { venueId },
      select: { id: true, slug: true },
    });
  }

  public async countEventsForVenue(venueId: string): Promise<number> {
    return this.prisma.event.count({ where: { venueId } });
  }

  public async deleteVenue(id: string): Promise<void> {
    await this.prisma.venue.delete({ where: { id } });
  }

  public async listVenues(params: {
    city?: string;
    ownerId?: string;
    page: number;
    limit: number;
  }): Promise<{ items: VenueRecord[]; totalItems: number }> {
    const where: Prisma.VenueWhereInput = {
      ...(params.ownerId ? { ownerId: params.ownerId } : {}),
      ...(params.city ? { city: { contains: params.city, mode: 'insensitive' } } : {}),
    };

    const skip = (params.page - 1) * params.limit;
    const [items, totalItems] = await this.prisma.$transaction([
      this.prisma.venue.findMany({
        where,
        include: {
          _count: { select: { seats: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: params.limit,
      }),
      this.prisma.venue.count({ where }),
    ]);

    return { items, totalItems };
  }

  public async addSeatsAtomic(
    venueId: string,
    seats: VenueSeatInput[],
  ): Promise<{ addedCount: number; seats: VenueSeatRecord[] }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<LockedVenueRow[]>`
          SELECT id, total_capacity
          FROM venues
          WHERE id = ${venueId}::uuid
          FOR UPDATE
        `;

        const lockedVenue = rows[0];
        if (!lockedVenue) {
          throw new NotFoundError('Venue not found');
        }

        const existingCount = await tx.venueSeat.count({ where: { venueId } });
        if (existingCount + seats.length > lockedVenue.total_capacity) {
          throw new BadRequestError(
            `Adding ${seats.length} seat(s) exceeds venue totalCapacity (${lockedVenue.total_capacity}); current seat count is ${existingCount}`,
          );
        }

        const created = await tx.venueSeat.createManyAndReturn({
          data: seats.map((seat) => ({
            venueId,
            section: seat.section,
            rowLabel: seat.rowLabel,
            seatNumber: seat.seatNumber,
            seatCategory: seat.seatCategory,
          })),
        });

        return {
          addedCount: created.length,
          seats: created,
        };
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictError('One or more seats already exist in this venue');
      }
      throw err;
    }
  }
}
