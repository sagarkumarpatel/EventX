import { UserRole, type BookingDto, type PaginationMeta } from '@eventx/shared-types';
import type { Logger } from 'pino';
import { hashToken } from '../../shared/crypto';
import { ForbiddenError, NotFoundError } from '../../shared/errors';
import type { AuthenticatedUser } from '../../types/express';
import type { BookingRepository } from './booking.repository';
import type { CreateBookingInput, ListBookingsQuery } from './booking.schema';
import { toBookingDto, type CreateBookingResult, type RedisHoldTracker } from './booking.types';

export interface BookingServiceConfig {
  holdTtlSeconds: number;
}

const HOLD_KEY_PREFIX = 'hold:booking:';

export class BookingService {
  constructor(
    private readonly bookingRepo: BookingRepository,
    private readonly config: BookingServiceConfig,
    private readonly redis?: RedisHoldTracker,
    private readonly logger?: Logger,
  ) {}

  private async trackHoldInRedis(booking: BookingDto): Promise<void> {
    if (!this.redis || typeof this.redis.set !== 'function') {
      return;
    }

    try {
      const payload = JSON.stringify({
        bookingId: booking.id,
        eventId: booking.eventId,
        userId: booking.userId,
        seatIds: booking.items.map((item) => item.eventSeatId),
        expiresAt: booking.expiresAt,
      });
      await this.redis.set(
        `${HOLD_KEY_PREFIX}${booking.id}`,
        payload,
        'EX',
        this.config.holdTtlSeconds,
      );
    } catch (err) {
      this.logger?.warn(
        { err, bookingId: booking.id },
        'Failed to write ephemeral hold metadata to Redis; PostgreSQL hold remains authoritative',
      );
    }
  }

  private async clearHoldFromRedis(bookingId: string): Promise<void> {
    if (!this.redis || typeof this.redis.del !== 'function') {
      return;
    }

    try {
      await this.redis.del(`${HOLD_KEY_PREFIX}${bookingId}`);
    } catch (err) {
      this.logger?.warn(
        { err, bookingId },
        'Failed to delete ephemeral hold key from Redis; continuing cleanly',
      );
    }
  }

  public async createBooking(
    actor: AuthenticatedUser,
    input: CreateBookingInput,
    idempotencyKey: string,
    requestPath = '/api/v1/bookings',
  ): Promise<CreateBookingResult> {
    const sortedUniqueSeatIds = Array.from(new Set(input.seatIds)).sort();
    const requestHash = hashToken(
      JSON.stringify({
        eventId: input.eventId,
        seatIds: sortedUniqueSeatIds,
      }),
    );

    const result = await this.bookingRepo.createBookingAtomic({
      userId: actor.id,
      eventId: input.eventId,
      seatIds: sortedUniqueSeatIds,
      idempotencyKey,
      requestPath,
      requestHash,
      holdTtlSeconds: this.config.holdTtlSeconds,
    });

    if (!result.replayed) {
      await this.trackHoldInRedis(result.booking);
    }

    return result;
  }

  public async getBookingById(actor: AuthenticatedUser, bookingId: string): Promise<BookingDto> {
    const booking = await this.bookingRepo.findById(bookingId);
    if (!booking) {
      throw new NotFoundError('Booking not found');
    }

    if (actor.role !== UserRole.ADMIN && booking.userId !== actor.id) {
      throw new ForbiddenError('You do not have permission to view this booking');
    }

    return toBookingDto(booking);
  }

  public async listMyBookings(
    actor: AuthenticatedUser,
    query: ListBookingsQuery,
  ): Promise<{ bookings: BookingDto[]; meta: PaginationMeta }> {
    const { items, total } = await this.bookingRepo.listForUser(actor.id, query);
    return {
      bookings: items.map(toBookingDto),
      meta: {
        page: query.page,
        limit: query.limit,
        totalItems: total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  public async cancelBooking(actor: AuthenticatedUser, bookingId: string): Promise<BookingDto> {
    const cancelled = await this.bookingRepo.cancelBookingAtomic({
      bookingId,
      actorId: actor.id,
      isAdmin: actor.role === UserRole.ADMIN,
    });

    await this.clearHoldFromRedis(bookingId);
    return toBookingDto(cancelled);
  }
}
