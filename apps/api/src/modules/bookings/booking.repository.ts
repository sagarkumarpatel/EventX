import {
  BookingStatus as PrismaBookingStatus,
  EventStatus as PrismaEventStatus,
  Prisma,
  SeatStatus as PrismaSeatStatus,
  type PrismaClient,
} from '../../generated/prisma';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors';
import { insertOutboxEventTx } from '../notifications/outbox.repository';
import type { ListBookingsQuery } from './booking.schema';
import {
  bookingDetailInclude,
  toBookingDto,
  type BookingWithDetailsRecord,
  type CreateBookingResult,
} from './booking.types';

interface LockedEventSeatRow {
  id: string;
  event_id: string;
  status: PrismaSeatStatus;
  price_minor: number;
  currency: string;
}

interface LockedBookingRow {
  id: string;
  user_id: string;
  status: PrismaBookingStatus;
}

interface LockedIdRow {
  id: string;
}

interface LockedStaleBookingRow {
  id: string;
  user_id: string;
  event_id: string;
  total_minor: number;
  currency: string;
}

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export class BookingRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async createBookingAtomic(params: {
    userId: string;
    eventId: string;
    seatIds: string[];
    idempotencyKey: string;
    requestPath: string;
    requestHash: string;
    holdTtlSeconds: number;
  }): Promise<CreateBookingResult> {
    const sortedSeatIds = [...params.seatIds].sort();
    const advisoryLockKey = `${params.userId}:${params.requestPath}:${params.idempotencyKey}`;

    return this.prisma.$transaction(async (tx) => {
      // Serialize concurrent requests sharing the exact same (userId, path, Idempotency-Key)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${advisoryLockKey}))`;

      const now = new Date();
      const existingIdempotency = await tx.idempotencyKey.findUnique({
        where: {
          userId_key_requestPath: {
            userId: params.userId,
            key: params.idempotencyKey,
            requestPath: params.requestPath,
          },
        },
      });

      if (existingIdempotency) {
        if (existingIdempotency.expiresAt > now) {
          if (existingIdempotency.requestHash !== params.requestHash) {
            throw new ConflictError(
              'Idempotency-Key was already used with a different booking payload',
            );
          }

          return {
            replayed: true,
            statusCode: existingIdempotency.responseStatus,
            booking: existingIdempotency.responseBody as unknown as CreateBookingResult['booking'],
          };
        }

        await tx.idempotencyKey.delete({ where: { id: existingIdempotency.id } });
      }

      const event = await tx.event.findUnique({
        where: { id: params.eventId },
        select: {
          id: true,
          status: true,
          startsAt: true,
        },
      });

      if (!event) {
        throw new NotFoundError('Event not found');
      }
      if (event.status !== PrismaEventStatus.PUBLISHED) {
        throw new BadRequestError('Tickets can only be reserved for PUBLISHED events');
      }
      if (event.startsAt <= now) {
        throw new BadRequestError('Cannot reserve seats after the event has started');
      }

      // Lock all requested event_seats rows in deterministic ascending UUID order
      const lockedSeats = await tx.$queryRaw<LockedEventSeatRow[]>`
        SELECT id, event_id, status, price_minor, currency
        FROM event_seats
        WHERE id = ANY(${sortedSeatIds}::uuid[])
        ORDER BY id ASC
        FOR UPDATE
      `;

      if (lockedSeats.length !== sortedSeatIds.length) {
        throw new NotFoundError('One or more requested seats do not exist');
      }

      const wrongEventSeats = lockedSeats.filter((seat) => seat.event_id !== params.eventId);
      if (wrongEventSeats.length > 0) {
        throw new BadRequestError('One or more selected seats do not belong to this event');
      }

      const unavailableSeats = lockedSeats.filter(
        (seat) => seat.status !== PrismaSeatStatus.AVAILABLE,
      );
      if (unavailableSeats.length > 0) {
        const hasHeld = unavailableSeats.some((seat) => seat.status === PrismaSeatStatus.HELD);
        throw new ConflictError(
          hasHeld
            ? 'This ticket is temporarily unavailable. Please try again shortly.'
            : 'One or more selected seats are no longer available',
        );
      }

      const currencies = new Set(lockedSeats.map((seat) => seat.currency));
      if (currencies.size !== 1) {
        throw new BadRequestError('All seats in a single booking must share the same currency');
      }

      const totalMinor = lockedSeats.reduce((sum, seat) => sum + seat.price_minor, 0);
      const currency = lockedSeats[0]!.currency;
      const holdExpiresAt = new Date(now.getTime() + params.holdTtlSeconds * 1000);

      const createdBooking = await tx.booking.create({
        data: {
          userId: params.userId,
          eventId: params.eventId,
          status: PrismaBookingStatus.PENDING_PAYMENT,
          totalMinor,
          currency,
          expiresAt: holdExpiresAt,
          items: {
            create: lockedSeats.map((seat) => ({
              eventSeatId: seat.id,
              unitPriceMinor: seat.price_minor,
              currency: seat.currency,
            })),
          },
        },
      });

      const updatedSeatCount = await tx.eventSeat.updateMany({
        where: {
          id: { in: sortedSeatIds },
          eventId: params.eventId,
          status: PrismaSeatStatus.AVAILABLE,
        },
        data: {
          status: PrismaSeatStatus.HELD,
          heldByBookingId: createdBooking.id,
          holdExpiresAt,
          version: { increment: 1 },
        },
      });

      if (updatedSeatCount.count !== sortedSeatIds.length) {
        throw new ConflictError('Concurrent modification detected while holding seats');
      }

      const fullBooking = await tx.booking.findUniqueOrThrow({
        where: { id: createdBooking.id },
        include: bookingDetailInclude,
      });

      const bookingDto = toBookingDto(fullBooking);

      await tx.idempotencyKey.create({
        data: {
          userId: params.userId,
          key: params.idempotencyKey,
          requestPath: params.requestPath,
          requestHash: params.requestHash,
          responseStatus: 201,
          responseBody: bookingDto as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
        },
      });

      return {
        replayed: false,
        statusCode: 201,
        booking: bookingDto,
      };
    });
  }

  public async findById(bookingId: string): Promise<BookingWithDetailsRecord | null> {
    return this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: bookingDetailInclude,
    });
  }

  public async listForUser(
    userId: string,
    query: ListBookingsQuery,
  ): Promise<{ items: BookingWithDetailsRecord[]; total: number }> {
    const where: Prisma.BookingWhereInput = {
      userId,
      ...(query.status ? { status: query.status as unknown as PrismaBookingStatus } : {}),
    };

    const skip = (query.page - 1) * query.limit;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.booking.findMany({
        where,
        include: bookingDetailInclude,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.booking.count({ where }),
    ]);

    return { items, total };
  }

  public async cancelBookingAtomic(params: {
    bookingId: string;
    actorId: string;
    isAdmin: boolean;
  }): Promise<BookingWithDetailsRecord> {
    return this.prisma.$transaction(async (tx) => {
      const lockedBookings = await tx.$queryRaw<LockedBookingRow[]>`
        SELECT id, user_id, status
        FROM bookings
        WHERE id = ${params.bookingId}::uuid
        FOR UPDATE
      `;

      const lockedBooking = lockedBookings[0];
      if (!lockedBooking) {
        throw new NotFoundError('Booking not found');
      }

      if (!params.isAdmin && lockedBooking.user_id !== params.actorId) {
        throw new ForbiddenError('You do not have permission to cancel this booking');
      }

      if (lockedBooking.status === PrismaBookingStatus.CONFIRMED) {
        throw new BadRequestError(
          'Confirmed bookings cannot be cancelled without refund processing',
        );
      }

      if (lockedBooking.status !== PrismaBookingStatus.PENDING_PAYMENT) {
        throw new ConflictError(`Booking is already ${lockedBooking.status}`);
      }

      const lockedHeldSeats = await tx.$queryRaw<LockedIdRow[]>`
        SELECT id
        FROM event_seats
        WHERE held_by_booking_id = ${params.bookingId}::uuid
          AND status = 'HELD'::"SeatStatus"
        ORDER BY id ASC
        FOR UPDATE
      `;

      if (lockedHeldSeats.length > 0) {
        await tx.eventSeat.updateMany({
          where: {
            id: { in: lockedHeldSeats.map((s) => s.id) },
            heldByBookingId: params.bookingId,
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

      return tx.booking.update({
        where: { id: params.bookingId },
        data: {
          status: PrismaBookingStatus.CANCELLED,
          cancelledAt: new Date(),
        },
        include: bookingDetailInclude,
      });
    });
  }

  private async releaseStaleBookingsInTx(
    tx: Prisma.TransactionClient,
    staleBookings: LockedStaleBookingRow[],
  ): Promise<string[]> {
    if (staleBookings.length === 0) {
      return [];
    }

    const staleIds = staleBookings.map((row) => row.id);

    const lockedSeats = await tx.$queryRaw<LockedIdRow[]>`
      SELECT id
      FROM event_seats
      WHERE held_by_booking_id = ANY(${staleIds}::uuid[])
        AND status = 'HELD'::"SeatStatus"
      ORDER BY id ASC
      FOR UPDATE
    `;

    if (lockedSeats.length > 0) {
      await tx.eventSeat.updateMany({
        where: {
          id: { in: lockedSeats.map((s) => s.id) },
          heldByBookingId: { in: staleIds },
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

    await tx.booking.updateMany({
      where: {
        id: { in: staleIds },
        status: PrismaBookingStatus.PENDING_PAYMENT,
      },
      data: {
        status: PrismaBookingStatus.EXPIRED,
      },
    });

    for (const stale of staleBookings) {
      await insertOutboxEventTx(tx, {
        aggregateType: 'BOOKING',
        aggregateId: stale.id,
        eventType: 'booking.expired',
        routingKey: 'booking.expired',
        payload: {
          bookingId: stale.id,
          userId: stale.user_id,
          eventId: stale.event_id,
          totalMinor: stale.total_minor,
          currency: stale.currency,
        },
      });
    }

    return staleIds;
  }

  public async findStalePendingBookingsWithPayment(batchSize = 50): Promise<
    Array<{
      id: string;
      latestPayment: {
        id: string;
        status: string;
        providerOrderId: string;
        providerPaymentId: string | null;
        amountMinor: number;
        currency: string;
      } | null;
    }>
  > {
    const safeLimit = Math.max(1, Math.min(batchSize, 500));
    const rows = await this.prisma.booking.findMany({
      where: {
        status: PrismaBookingStatus.PENDING_PAYMENT,
        expiresAt: { lte: new Date() },
      },
      orderBy: { expiresAt: 'asc' },
      take: safeLimit,
      select: {
        id: true,
        payments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            providerOrderId: true,
            providerPaymentId: true,
            amountMinor: true,
            currency: true,
          },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      latestPayment: row.payments[0]
        ? {
            id: row.payments[0].id,
            status: row.payments[0].status,
            providerOrderId: row.payments[0].providerOrderId,
            providerPaymentId: row.payments[0].providerPaymentId,
            amountMinor: row.payments[0].amountMinor,
            currency: row.payments[0].currency,
          }
        : null,
    }));
  }

  public async expireSingleBookingIfStillPending(bookingId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedStaleBookingRow[]>`
        SELECT id, user_id, event_id, total_minor, currency
        FROM bookings
        WHERE id = ${bookingId}::uuid
          AND status = 'PENDING_PAYMENT'::"BookingStatus"
          AND expires_at <= NOW()
        FOR UPDATE SKIP LOCKED
      `;
      if (rows.length === 0) {
        return false;
      }
      await this.releaseStaleBookingsInTx(tx, rows);
      return true;
    });
  }

  public async expireStaleBookingsBatch(batchSize = 50): Promise<string[]> {
    const safeLimit = Math.max(1, Math.min(batchSize, 500));

    return this.prisma.$transaction(async (tx) => {
      const staleBookings = await tx.$queryRaw<LockedStaleBookingRow[]>`
        SELECT id, user_id, event_id, total_minor, currency
        FROM bookings
        WHERE status = 'PENDING_PAYMENT'::"BookingStatus"
          AND expires_at <= NOW()
        ORDER BY expires_at ASC
        LIMIT ${safeLimit}
        FOR UPDATE SKIP LOCKED
      `;

      return this.releaseStaleBookingsInTx(tx, staleBookings);
    });
  }
}
