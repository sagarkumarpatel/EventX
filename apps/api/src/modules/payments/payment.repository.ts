import crypto from 'node:crypto';
import {
  BookingStatus as PrismaBookingStatus,
  PaymentStatus as PrismaPaymentStatus,
  Prisma,
  type PrismaClient,
} from '../../generated/prisma';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors';
import type { ListPaymentsQuery } from './payment.schema';
import { paymentDetailInclude, toPaymentDto, type PaymentWithBookingRecord } from './payment.types';
import type { PaymentDto } from '@eventx/shared-types';

interface LockedBookingForPayment {
  id: string;
  user_id: string;
  status: PrismaBookingStatus;
  total_minor: number;
  currency: string;
  expires_at: Date;
}

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export type PreparedPaymentAttempt =
  | {
      kind: 'replay';
      statusCode: number;
      payment: PaymentDto;
    }
  | {
      kind: 'created';
      paymentId: string;
      bookingId: string;
      userId: string;
      amountMinor: number;
      currency: string;
      attemptNumber: number;
    };

export class PaymentRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async preparePaymentOrderAttempt(params: {
    userId: string;
    isAdmin: boolean;
    bookingId: string;
    provider: string;
    idempotencyKey: string;
    requestPath: string;
    requestHash: string;
  }): Promise<PreparedPaymentAttempt> {
    const advisoryKey = `${params.userId}:${params.requestPath}:${params.idempotencyKey}`;

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${advisoryKey}))`;

      const now = new Date();
      const existingIdem = await tx.idempotencyKey.findUnique({
        where: {
          userId_key_requestPath: {
            userId: params.userId,
            key: params.idempotencyKey,
            requestPath: params.requestPath,
          },
        },
      });

      if (existingIdem) {
        if (existingIdem.expiresAt > now) {
          if (existingIdem.requestHash !== params.requestHash) {
            throw new ConflictError(
              'Idempotency-Key was already used with a different payment request',
            );
          }

          return {
            kind: 'replay',
            statusCode: existingIdem.responseStatus,
            payment: existingIdem.responseBody as unknown as PaymentDto,
          };
        }

        await tx.idempotencyKey.delete({ where: { id: existingIdem.id } });
      }

      const lockedBookings = await tx.$queryRaw<LockedBookingForPayment[]>`
        SELECT id, user_id, status, total_minor, currency, expires_at
        FROM bookings
        WHERE id = ${params.bookingId}::uuid
        FOR UPDATE
      `;

      const booking = lockedBookings[0];
      if (!booking) {
        throw new NotFoundError('Booking not found');
      }

      if (!params.isAdmin && booking.user_id !== params.userId) {
        throw new ForbiddenError('You do not have permission to initiate payment for this booking');
      }

      if (booking.status !== PrismaBookingStatus.PENDING_PAYMENT) {
        throw new ConflictError(
          `Cannot initiate payment for booking with status ${booking.status}`,
        );
      }

      if (booking.expires_at <= now) {
        throw new ConflictError('Reservation hold has expired before payment initiation');
      }

      const existingPayments = await tx.payment.findMany({
        where: { bookingId: params.bookingId },
        select: { id: true, status: true },
      });

      const settledOrActive = existingPayments.find(
        (p) =>
          p.status === PrismaPaymentStatus.SUCCEEDED ||
          p.status === PrismaPaymentStatus.REFUNDED ||
          p.status === PrismaPaymentStatus.PENDING ||
          p.status === PrismaPaymentStatus.PROCESSING,
      );

      if (settledOrActive) {
        if (
          settledOrActive.status === PrismaPaymentStatus.SUCCEEDED ||
          settledOrActive.status === PrismaPaymentStatus.REFUNDED
        ) {
          throw new ConflictError('Booking payment has already been settled');
        }
        throw new ConflictError(
          'An active payment order already exists for this booking; complete or verify that payment before retrying',
        );
      }

      const attemptNumber = existingPayments.length + 1;
      const created = await tx.payment.create({
        data: {
          bookingId: booking.id,
          userId: booking.user_id,
          provider: params.provider,
          providerOrderId: `pending:${crypto.randomUUID()}`,
          status: PrismaPaymentStatus.PENDING,
          amountMinor: booking.total_minor,
          currency: booking.currency,
          attemptNumber,
        },
      });

      return {
        kind: 'created',
        paymentId: created.id,
        bookingId: booking.id,
        userId: booking.user_id,
        amountMinor: booking.total_minor,
        currency: booking.currency,
        attemptNumber,
      };
    });
  }

  public async finalizePaymentOrderCreation(params: {
    paymentId: string;
    actorId: string;
    idempotencyKey: string;
    requestPath: string;
    requestHash: string;
    providerOrderId: string;
    providerPaymentId: string;
    status: 'PENDING' | 'PROCESSING';
    checkoutUrl: string;
  }): Promise<PaymentWithBookingRecord> {
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.payment.update({
        where: { id: params.paymentId },
        data: {
          providerOrderId: params.providerOrderId,
          providerPaymentId: params.providerPaymentId,
          status:
            params.status === 'PROCESSING'
              ? PrismaPaymentStatus.PROCESSING
              : PrismaPaymentStatus.PENDING,
          checkoutUrl: params.checkoutUrl,
        },
        include: paymentDetailInclude,
      });

      const dto = toPaymentDto(updated);

      await tx.idempotencyKey.create({
        data: {
          userId: params.actorId,
          key: params.idempotencyKey,
          requestPath: params.requestPath,
          requestHash: params.requestHash,
          responseStatus: 201,
          responseBody: dto as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
        },
      });

      return updated;
    });
  }

  public async markOrderCreationFailed(paymentId: string, reason: string): Promise<void> {
    await this.prisma.payment.update({
      where: { id: paymentId },
      data: {
        status: PrismaPaymentStatus.FAILED,
        failureReason: reason.slice(0, 500),
        failedAt: new Date(),
      },
    });
  }

  public async markPaymentFailedFromVerification(
    paymentId: string,
    reason?: string,
  ): Promise<PaymentWithBookingRecord> {
    return this.prisma.payment.update({
      where: { id: paymentId },
      data: {
        status: PrismaPaymentStatus.FAILED,
        failureReason: (reason ?? 'Payment declined by provider').slice(0, 500),
        failedAt: new Date(),
      },
      include: paymentDetailInclude,
    });
  }

  public async findById(paymentId: string): Promise<PaymentWithBookingRecord | null> {
    return this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: paymentDetailInclude,
    });
  }

  public async listPayments(params: {
    actorId: string;
    isAdmin: boolean;
    query: ListPaymentsQuery;
  }): Promise<{ items: PaymentWithBookingRecord[]; total: number }> {
    const where: Prisma.PaymentWhereInput = {
      ...(params.isAdmin ? {} : { userId: params.actorId }),
      ...(params.query.status
        ? { status: params.query.status as unknown as PrismaPaymentStatus }
        : {}),
      ...(params.query.bookingId ? { bookingId: params.query.bookingId } : {}),
    };

    const skip = (params.query.page - 1) * params.query.limit;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.payment.findMany({
        where,
        include: paymentDetailInclude,
        orderBy: { createdAt: 'desc' },
        skip,
        take: params.query.limit,
      }),
      this.prisma.payment.count({ where }),
    ]);

    return { items, total };
  }
}
