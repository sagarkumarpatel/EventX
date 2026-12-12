import crypto from 'node:crypto';
import type {
  OrganizerEventRevenueDto,
  OrganizerPaymentRecordDto,
  OrganizerRevenueOverviewDto,
  PaginationMeta,
  PaymentDto,
  PaymentStatus,
} from '@eventx/shared-types';
import {
  BookingStatus as PrismaBookingStatus,
  PaymentStatus as PrismaPaymentStatus,
  Prisma,
  SeatStatus as PrismaSeatStatus,
  WebhookEventStatus as PrismaWebhookEventStatus,
  type PrismaClient,
} from '../../generated/prisma';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors';
import { insertOutboxEventTx } from '../notifications/outbox.repository';
import type { ParsedProviderWebhookEvent } from './payment-provider.interface';
import type { ListPaymentsQuery } from './payment.schema';
import { paymentDetailInclude, toPaymentDto, type PaymentWithBookingRecord } from './payment.types';

interface LockedBookingForPayment {
  id: string;
  user_id: string;
  event_id: string;
  status: PrismaBookingStatus;
  total_minor: number;
  currency: string;
  expires_at: Date;
}

interface LockedPaymentForSettlement {
  id: string;
  booking_id: string;
  user_id: string;
  status: PrismaPaymentStatus;
  amount_minor: number;
  currency: string;
  provider_payment_id: string | null;
}

interface LockedBookingSeatRow {
  id: string;
  status: PrismaSeatStatus;
  held_by_booking_id: string | null;
}

interface LockedRefundBookingMeta {
  id: string;
  status: PrismaBookingStatus;
  starts_at: Date;
}

export type WebhookSettlementOutcome =
  | {
      deduplicated: true;
      outcome: 'DUPLICATE_IGNORED';
      needsAutoRefund: false;
    }
  | {
      deduplicated: false;
      outcome: 'CONFIRMED' | 'LATE_PAYMENT_RECOVERED' | 'FAILED' | 'ALREADY_SETTLED' | 'IGNORED';
      paymentId: string;
      bookingId: string;
      needsAutoRefund: false;
    }
  | {
      deduplicated: false;
      outcome: 'LATE_PAYMENT_NEEDS_REFUND';
      paymentId: string;
      bookingId: string;
      providerPaymentId: string;
      amountMinor: number;
      currency: string;
      needsAutoRefund: true;
    };

export interface PreparedManualRefund {
  paymentId: string;
  bookingId: string;
  providerPaymentId: string;
  amountMinor: number;
  currency: string;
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
        SELECT id, user_id, event_id, status, total_minor, currency, expires_at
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
    const cleanReason = (reason ?? 'Payment declined by provider').slice(0, 500);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: PrismaPaymentStatus.FAILED,
          failureReason: cleanReason,
          failedAt: new Date(),
        },
        include: paymentDetailInclude,
      });

      await insertOutboxEventTx(tx, {
        aggregateType: 'PAYMENT',
        aggregateId: updated.id,
        eventType: 'payment.failed',
        routingKey: 'payment.failed',
        payload: {
          paymentId: updated.id,
          bookingId: updated.bookingId,
          userId: updated.userId,
          eventId: updated.booking.eventId,
          amountMinor: updated.amountMinor,
          currency: updated.currency,
          reason: cleanReason,
        },
      });

      return updated;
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

  public async processWebhookEventAtomic(params: {
    provider: string;
    event: ParsedProviderWebhookEvent;
  }): Promise<WebhookSettlementOutcome> {
    const { provider, event } = params;

    return this.prisma.$transaction(async (tx) => {
      let webhookEventId: string;
      try {
        const createdWebhook = await tx.webhookEvent.create({
          data: {
            provider,
            providerEventId: event.providerEventId,
            eventType: event.eventType,
            payload: event.rawPayload as Prisma.InputJsonValue,
            status: PrismaWebhookEventStatus.RECEIVED,
          },
          select: { id: true },
        });
        webhookEventId = createdWebhook.id;
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          return {
            deduplicated: true,
            outcome: 'DUPLICATE_IGNORED',
            needsAutoRefund: false,
          };
        }
        throw err;
      }

      const lockedPayments = await tx.$queryRaw<LockedPaymentForSettlement[]>`
        SELECT id, booking_id, user_id, status, amount_minor, currency, provider_payment_id
        FROM payments
        WHERE provider_order_id = ${event.providerOrderId}
        FOR UPDATE
      `;

      const payment = lockedPayments[0];
      if (!payment) {
        throw new NotFoundError('Payment order not found for webhook event');
      }

      if (payment.amount_minor !== event.amountMinor || payment.currency !== event.currency) {
        throw new BadRequestError('Webhook amount or currency does not match payment record');
      }

      const lockedBookings = await tx.$queryRaw<LockedBookingForPayment[]>`
        SELECT id, user_id, event_id, status, total_minor, currency, expires_at
        FROM bookings
        WHERE id = ${payment.booking_id}::uuid
        FOR UPDATE
      `;

      const booking = lockedBookings[0];
      if (!booking) {
        throw new NotFoundError('Booking not found for payment record');
      }

      const now = new Date();

      if (event.eventType === 'payment.failed') {
        if (
          payment.status === PrismaPaymentStatus.SUCCEEDED ||
          payment.status === PrismaPaymentStatus.REFUNDED
        ) {
          await tx.webhookEvent.update({
            where: { id: webhookEventId },
            data: { status: PrismaWebhookEventStatus.IGNORED, processedAt: now },
          });
          return {
            deduplicated: false,
            outcome: 'ALREADY_SETTLED',
            paymentId: payment.id,
            bookingId: booking.id,
            needsAutoRefund: false,
          };
        }

        const failureReason = (event.failureReason ?? 'Payment failed at gateway').slice(0, 500);
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: PrismaPaymentStatus.FAILED,
            providerPaymentId: event.providerPaymentId,
            failureReason,
            failedAt: now,
          },
        });

        await insertOutboxEventTx(tx, {
          aggregateType: 'PAYMENT',
          aggregateId: payment.id,
          eventType: 'payment.failed',
          routingKey: 'payment.failed',
          payload: {
            paymentId: payment.id,
            bookingId: booking.id,
            userId: payment.user_id,
            eventId: booking.event_id,
            amountMinor: payment.amount_minor,
            currency: payment.currency,
            reason: failureReason,
          },
        });

        await tx.webhookEvent.update({
          where: { id: webhookEventId },
          data: { status: PrismaWebhookEventStatus.PROCESSED, processedAt: now },
        });

        return {
          deduplicated: false,
          outcome: 'FAILED',
          paymentId: payment.id,
          bookingId: booking.id,
          needsAutoRefund: false,
        };
      }

      // event.eventType === 'payment.succeeded'
      if (
        payment.status === PrismaPaymentStatus.SUCCEEDED ||
        payment.status === PrismaPaymentStatus.REFUNDED
      ) {
        await tx.webhookEvent.update({
          where: { id: webhookEventId },
          data: { status: PrismaWebhookEventStatus.IGNORED, processedAt: now },
        });
        return {
          deduplicated: false,
          outcome: 'ALREADY_SETTLED',
          paymentId: payment.id,
          bookingId: booking.id,
          needsAutoRefund: false,
        };
      }

      const bookingSeats = await tx.$queryRaw<LockedBookingSeatRow[]>`
        SELECT es.id, es.status, es.held_by_booking_id
        FROM booking_items bi
        INNER JOIN event_seats es ON es.id = bi.event_seat_id
        WHERE bi.booking_id = ${booking.id}::uuid
        ORDER BY es.id ASC
        FOR UPDATE OF es
      `;

      const seatIds = bookingSeats.map((s) => s.id);
      const allSeatsHeldByThisBooking =
        bookingSeats.length > 0 &&
        bookingSeats.every(
          (s) => s.status === PrismaSeatStatus.HELD && s.held_by_booking_id === booking.id,
        );

      if (booking.status === PrismaBookingStatus.PENDING_PAYMENT && allSeatsHeldByThisBooking) {
        await tx.eventSeat.updateMany({
          where: { id: { in: seatIds } },
          data: {
            status: PrismaSeatStatus.BOOKED,
            heldByBookingId: booking.id,
            holdExpiresAt: null,
            version: { increment: 1 },
          },
        });

        await tx.booking.update({
          where: { id: booking.id },
          data: {
            status: PrismaBookingStatus.CONFIRMED,
            confirmedAt: now,
          },
        });

        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: PrismaPaymentStatus.SUCCEEDED,
            providerPaymentId: event.providerPaymentId,
            succeededAt: now,
          },
        });

        await insertOutboxEventTx(tx, {
          aggregateType: 'PAYMENT',
          aggregateId: payment.id,
          eventType: 'payment.succeeded',
          routingKey: 'payment.succeeded',
          payload: {
            paymentId: payment.id,
            bookingId: booking.id,
            userId: payment.user_id,
            eventId: booking.event_id,
            amountMinor: payment.amount_minor,
            currency: payment.currency,
            providerPaymentId: event.providerPaymentId,
          },
        });

        await insertOutboxEventTx(tx, {
          aggregateType: 'BOOKING',
          aggregateId: booking.id,
          eventType: 'booking.confirmed',
          routingKey: 'booking.confirmed',
          payload: {
            bookingId: booking.id,
            userId: payment.user_id,
            eventId: booking.event_id,
            totalMinor: booking.total_minor,
            currency: booking.currency,
            seatCount: seatIds.length,
            lateRecovered: false,
          },
        });

        await tx.webhookEvent.update({
          where: { id: webhookEventId },
          data: { status: PrismaWebhookEventStatus.PROCESSED, processedAt: now },
        });

        return {
          deduplicated: false,
          outcome: 'CONFIRMED',
          paymentId: payment.id,
          bookingId: booking.id,
          needsAutoRefund: false,
        };
      }

      const allSeatsReacquirable =
        booking.status === PrismaBookingStatus.EXPIRED &&
        bookingSeats.length > 0 &&
        bookingSeats.every(
          (s) => s.status === PrismaSeatStatus.AVAILABLE && s.held_by_booking_id === null,
        );

      if (allSeatsReacquirable) {
        await tx.eventSeat.updateMany({
          where: { id: { in: seatIds } },
          data: {
            status: PrismaSeatStatus.BOOKED,
            heldByBookingId: booking.id,
            holdExpiresAt: null,
            version: { increment: 1 },
          },
        });

        await tx.booking.update({
          where: { id: booking.id },
          data: {
            status: PrismaBookingStatus.CONFIRMED,
            confirmedAt: now,
          },
        });

        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: PrismaPaymentStatus.SUCCEEDED,
            providerPaymentId: event.providerPaymentId,
            succeededAt: now,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: payment.user_id,
            action: 'LATE_PAYMENT_RECOVERED',
            targetType: 'BOOKING',
            targetId: booking.id,
            metadata: {
              paymentId: payment.id,
              providerEventId: event.providerEventId,
              recoveredSeatIds: seatIds,
            },
          },
        });

        await insertOutboxEventTx(tx, {
          aggregateType: 'PAYMENT',
          aggregateId: payment.id,
          eventType: 'payment.succeeded',
          routingKey: 'payment.succeeded',
          payload: {
            paymentId: payment.id,
            bookingId: booking.id,
            userId: payment.user_id,
            eventId: booking.event_id,
            amountMinor: payment.amount_minor,
            currency: payment.currency,
            providerPaymentId: event.providerPaymentId,
          },
        });

        await insertOutboxEventTx(tx, {
          aggregateType: 'BOOKING',
          aggregateId: booking.id,
          eventType: 'booking.confirmed',
          routingKey: 'booking.confirmed',
          payload: {
            bookingId: booking.id,
            userId: payment.user_id,
            eventId: booking.event_id,
            totalMinor: booking.total_minor,
            currency: booking.currency,
            seatCount: seatIds.length,
            lateRecovered: true,
          },
        });

        await tx.webhookEvent.update({
          where: { id: webhookEventId },
          data: { status: PrismaWebhookEventStatus.PROCESSED, processedAt: now },
        });

        return {
          deduplicated: false,
          outcome: 'LATE_PAYMENT_RECOVERED',
          paymentId: payment.id,
          bookingId: booking.id,
          needsAutoRefund: false,
        };
      }

      // Late payment after expiry/cancellation where seats cannot be safely re-acquired:
      // record payment success first, then trigger automatic auditable refund outside DB lock.
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PrismaPaymentStatus.SUCCEEDED,
          providerPaymentId: event.providerPaymentId,
          succeededAt: now,
        },
      });

      await insertOutboxEventTx(tx, {
        aggregateType: 'PAYMENT',
        aggregateId: payment.id,
        eventType: 'payment.succeeded',
        routingKey: 'payment.succeeded',
        payload: {
          paymentId: payment.id,
          bookingId: booking.id,
          userId: payment.user_id,
          eventId: booking.event_id,
          amountMinor: payment.amount_minor,
          currency: payment.currency,
          providerPaymentId: event.providerPaymentId,
        },
      });

      await tx.webhookEvent.update({
        where: { id: webhookEventId },
        data: { status: PrismaWebhookEventStatus.PROCESSED, processedAt: now },
      });

      return {
        deduplicated: false,
        outcome: 'LATE_PAYMENT_NEEDS_REFUND',
        paymentId: payment.id,
        bookingId: booking.id,
        providerPaymentId: event.providerPaymentId,
        amountMinor: payment.amount_minor,
        currency: payment.currency,
        needsAutoRefund: true,
      };
    });
  }

  public async prepareManualRefund(params: {
    paymentId: string;
    actorId: string;
    isAdmin: boolean;
  }): Promise<PreparedManualRefund> {
    return this.prisma.$transaction(async (tx) => {
      const lockedPayments = await tx.$queryRaw<LockedPaymentForSettlement[]>`
        SELECT id, booking_id, user_id, status, amount_minor, currency, provider_payment_id
        FROM payments
        WHERE id = ${params.paymentId}::uuid
        FOR UPDATE
      `;

      const payment = lockedPayments[0];
      if (!payment) {
        throw new NotFoundError('Payment not found');
      }

      if (!params.isAdmin && payment.user_id !== params.actorId) {
        throw new ForbiddenError('You do not have permission to refund this payment');
      }

      if (
        payment.status !== PrismaPaymentStatus.SUCCEEDED &&
        payment.status !== PrismaPaymentStatus.REFUND_PENDING &&
        payment.status !== PrismaPaymentStatus.REFUND_FAILED
      ) {
        throw new ConflictError(`Cannot refund payment in status ${payment.status}`);
      }

      const bookingRows = await tx.$queryRaw<LockedRefundBookingMeta[]>`
        SELECT b.id, b.status, e.starts_at
        FROM bookings b
        INNER JOIN events e ON e.id = b.event_id
        WHERE b.id = ${payment.booking_id}::uuid
        FOR UPDATE OF b
      `;

      const booking = bookingRows[0];
      if (!booking) {
        throw new NotFoundError('Associated booking not found');
      }

      if (!params.isAdmin && booking.starts_at <= new Date()) {
        throw new BadRequestError('Refunds after an event has started require admin approval');
      }

      return {
        paymentId: payment.id,
        bookingId: booking.id,
        providerPaymentId: payment.provider_payment_id ?? payment.id,
        amountMinor: payment.amount_minor,
        currency: payment.currency,
      };
    });
  }

  public async finalizeRefundAtomic(params: {
    paymentId: string;
    actorId: string | null;
    action: 'PAYMENT_REFUNDED' | 'LATE_PAYMENT_AUTO_REFUNDED';
    refundedMinor: number;
    providerRefundId: string;
    reason: string;
    ipAddress?: string;
  }): Promise<PaymentWithBookingRecord> {
    return this.prisma.$transaction(async (tx) => {
      const lockedPayments = await tx.$queryRaw<LockedPaymentForSettlement[]>`
        SELECT id, booking_id, user_id, status, amount_minor, currency, provider_payment_id
        FROM payments
        WHERE id = ${params.paymentId}::uuid
        FOR UPDATE
      `;

      const payment = lockedPayments[0];
      if (!payment) {
        throw new NotFoundError('Payment not found');
      }

      if (payment.status === PrismaPaymentStatus.REFUNDED) {
        const alreadyRefunded = await tx.payment.findUnique({
          where: { id: payment.id },
          include: paymentDetailInclude,
        });
        if (alreadyRefunded) {
          return alreadyRefunded;
        }
      }

      const lockedBookings = await tx.$queryRaw<LockedBookingForPayment[]>`
        SELECT id, user_id, event_id, status, total_minor, currency, expires_at
        FROM bookings
        WHERE id = ${payment.booking_id}::uuid
        FOR UPDATE
      `;

      const booking = lockedBookings[0];
      const now = new Date();

      if (
        booking &&
        (booking.status === PrismaBookingStatus.CONFIRMED ||
          booking.status === PrismaBookingStatus.REFUND_PENDING)
      ) {
        const bookedSeats = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id
          FROM event_seats
          WHERE held_by_booking_id = ${booking.id}::uuid
            AND status = 'BOOKED'::"SeatStatus"
          ORDER BY id ASC
          FOR UPDATE
        `;

        if (bookedSeats.length > 0) {
          await tx.eventSeat.updateMany({
            where: {
              id: { in: bookedSeats.map((s) => s.id) },
              heldByBookingId: booking.id,
              status: PrismaSeatStatus.BOOKED,
            },
            data: {
              status: PrismaSeatStatus.AVAILABLE,
              heldByBookingId: null,
              holdExpiresAt: null,
              version: { increment: 1 },
            },
          });
        }

        await tx.booking.update({
          where: { id: booking.id },
          data: {
            status: PrismaBookingStatus.CANCELLED,
            cancelledAt: now,
          },
        });
      }

      const updatedPayment = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PrismaPaymentStatus.REFUNDED,
          refundedMinor: params.refundedMinor,
          providerRefundId: params.providerRefundId,
          refundReason: params.reason.slice(0, 500),
          refundedAt: now,
        },
        include: paymentDetailInclude,
      });

      await tx.auditLog.create({
        data: {
          actorId: params.actorId,
          action: params.action,
          targetType: 'PAYMENT',
          targetId: payment.id,
          ipAddress: params.ipAddress ?? null,
          metadata: {
            paymentId: payment.id,
            bookingId: payment.booking_id,
            refundedMinor: params.refundedMinor,
            currency: payment.currency,
            providerRefundId: params.providerRefundId,
            reason: params.reason,
          },
        },
      });

      await insertOutboxEventTx(tx, {
        aggregateType: 'PAYMENT',
        aggregateId: payment.id,
        eventType: 'payment.refunded',
        routingKey: 'payment.refunded',
        payload: {
          paymentId: payment.id,
          bookingId: payment.booking_id,
          userId: payment.user_id,
          eventId: booking?.event_id,
          refundedMinor: params.refundedMinor,
          currency: payment.currency,
          reason: params.reason,
          action: params.action,
        },
      });

      return updatedPayment;
    });
  }

  public async markRefundFailedAtomic(params: {
    paymentId: string;
    actorId: string | null;
    reason: string;
  }): Promise<void> {
    const cleanReason = params.reason.slice(0, 500);
    await this.prisma.$transaction(async (tx) => {
      const lockedPayments = await tx.$queryRaw<LockedPaymentForSettlement[]>`
        SELECT id, booking_id, user_id, status, amount_minor, currency, provider_payment_id
        FROM payments
        WHERE id = ${params.paymentId}::uuid
        FOR UPDATE
      `;
      const payment = lockedPayments[0];
      if (!payment || payment.status === PrismaPaymentStatus.REFUNDED) {
        return;
      }

      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PrismaPaymentStatus.REFUND_FAILED,
          failureReason: cleanReason,
          failedAt: new Date(),
        },
        include: paymentDetailInclude,
      });

      await tx.auditLog.create({
        data: {
          actorId: params.actorId,
          action: 'PAYMENT_REFUND_FAILED',
          targetType: 'PAYMENT',
          targetId: payment.id,
          metadata: {
            paymentId: payment.id,
            bookingId: payment.booking_id,
            reason: cleanReason,
          },
        },
      });

      await insertOutboxEventTx(tx, {
        aggregateType: 'PAYMENT',
        aggregateId: payment.id,
        eventType: 'payment.refund_failed',
        routingKey: 'payment.refund_failed',
        payload: {
          paymentId: payment.id,
          bookingId: payment.booking_id,
          userId: payment.user_id,
          eventId: updated.booking.eventId,
          amountMinor: payment.amount_minor,
          currency: payment.currency,
          reason: cleanReason,
        },
      });
    });
  }

  private async assertOrganizerOwnsEvent(organizerId: string, eventId: string): Promise<void> {
    const evt = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { organizerId: true },
    });
    if (!evt) {
      throw new NotFoundError('Event not found');
    }
    if (evt.organizerId !== organizerId) {
      throw new ForbiddenError('You do not have permission to access this event');
    }
  }

  public async getOrganizerRevenueOverview(params: {
    organizerId: string;
    eventId?: string;
    from?: Date;
    to?: Date;
  }): Promise<OrganizerRevenueOverviewDto> {
    if (params.eventId) {
      await this.assertOrganizerOwnsEvent(params.organizerId, params.eventId);
    }

    const eventWhere: Prisma.EventWhereInput = {
      organizerId: params.organizerId,
      archivedAt: null,
      ...(params.eventId ? { id: params.eventId } : {}),
    };

    const paymentDateFilter =
      params.from || params.to
        ? {
            createdAt: {
              ...(params.from ? { gte: params.from } : {}),
              ...(params.to ? { lte: params.to } : {}),
            },
          }
        : {};

    const [events, payments, confirmedBookingItems] = await Promise.all([
      this.prisma.event.findMany({
        where: eventWhere,
        include: {
          venue: { select: { name: true, city: true } },
        },
        orderBy: { startsAt: 'desc' },
      }),
      this.prisma.payment.findMany({
        where: {
          ...paymentDateFilter,
          booking: {
            event: eventWhere,
          },
        },
        select: {
          status: true,
          amountMinor: true,
          refundedMinor: true,
          currency: true,
          booking: {
            select: {
              eventId: true,
            },
          },
        },
      }),
      this.prisma.bookingItem.findMany({
        where: {
          booking: {
            ...paymentDateFilter,
            event: eventWhere,
            status: PrismaBookingStatus.CONFIRMED,
            payments: {
              some: {
                status: PrismaPaymentStatus.SUCCEEDED,
              },
            },
          },
        },
        select: {
          booking: {
            select: {
              eventId: true,
            },
          },
        },
      }),
    ]);

    const ticketsByEvent = new Map<string, number>();
    for (const item of confirmedBookingItems) {
      const evtId = item.booking.eventId;
      ticketsByEvent.set(evtId, (ticketsByEvent.get(evtId) ?? 0) + 1);
    }

    interface EventBucket {
      successfulPaymentsCount: number;
      grossRevenueMinor: number;
      totalRefundedMinor: number;
      refundPendingCount: number;
      refundPendingMinor: number;
      refundFailedCount: number;
      refundFailedMinor: number;
      currency: string;
    }

    const buckets = new Map<string, EventBucket>();
    for (const p of payments) {
      const evtId = p.booking.eventId;
      const bucket: EventBucket = buckets.get(evtId) ?? {
        successfulPaymentsCount: 0,
        grossRevenueMinor: 0,
        totalRefundedMinor: 0,
        refundPendingCount: 0,
        refundPendingMinor: 0,
        refundFailedCount: 0,
        refundFailedMinor: 0,
        currency: p.currency,
      };

      if (p.status === PrismaPaymentStatus.SUCCEEDED) {
        bucket.successfulPaymentsCount += 1;
        bucket.grossRevenueMinor += p.amountMinor;
      } else if (p.status === PrismaPaymentStatus.REFUNDED) {
        bucket.successfulPaymentsCount += 1;
        bucket.grossRevenueMinor += p.amountMinor;
        bucket.totalRefundedMinor += p.refundedMinor > 0 ? p.refundedMinor : p.amountMinor;
      } else if (p.status === PrismaPaymentStatus.REFUND_PENDING) {
        bucket.successfulPaymentsCount += 1;
        bucket.grossRevenueMinor += p.amountMinor;
        bucket.refundPendingCount += 1;
        bucket.refundPendingMinor += p.amountMinor;
      } else if (p.status === PrismaPaymentStatus.REFUND_FAILED) {
        bucket.successfulPaymentsCount += 1;
        bucket.grossRevenueMinor += p.amountMinor;
        bucket.refundFailedCount += 1;
        bucket.refundFailedMinor += p.amountMinor;
      }

      buckets.set(evtId, bucket);
    }

    let totalRevenueMinor = 0;
    let totalSuccessfulPayments = 0;
    let totalTicketsSold = 0;
    let totalRefundsMinor = 0;
    let refundPendingCount = 0;
    let refundPendingMinor = 0;
    let refundFailedCount = 0;
    let refundFailedMinor = 0;
    let summaryCurrency = 'USD';

    const eventBreakdown: OrganizerEventRevenueDto[] = events.map((evt) => {
      const bucket = buckets.get(evt.id);
      const ticketsSold = ticketsByEvent.get(evt.id) ?? 0;
      const grossRevenueMinor = bucket?.grossRevenueMinor ?? 0;
      const totalRefundedMinor = bucket?.totalRefundedMinor ?? 0;
      const netRevenueMinor = Math.max(0, grossRevenueMinor - totalRefundedMinor);
      const currency = bucket?.currency ?? 'USD';
      if (bucket?.currency) {
        summaryCurrency = bucket.currency;
      }

      totalRevenueMinor += grossRevenueMinor;
      totalSuccessfulPayments += bucket?.successfulPaymentsCount ?? 0;
      totalTicketsSold += ticketsSold;
      totalRefundsMinor += totalRefundedMinor;
      refundPendingCount += bucket?.refundPendingCount ?? 0;
      refundPendingMinor += bucket?.refundPendingMinor ?? 0;
      refundFailedCount += bucket?.refundFailedCount ?? 0;
      refundFailedMinor += bucket?.refundFailedMinor ?? 0;

      return {
        eventId: evt.id,
        title: evt.title,
        category: evt.category,
        status: evt.status,
        startsAt: evt.startsAt.toISOString(),
        endsAt: evt.endsAt.toISOString(),
        venueName: evt.venue?.name ?? null,
        venueCity: evt.venue?.city ?? null,
        ticketsSold,
        successfulPaymentsCount: bucket?.successfulPaymentsCount ?? 0,
        grossRevenueMinor,
        totalRefundedMinor,
        netRevenueMinor,
        refundPendingCount: bucket?.refundPendingCount ?? 0,
        refundFailedCount: bucket?.refundFailedCount ?? 0,
        currency,
      };
    });

    return {
      summary: {
        totalRevenueMinor,
        totalSuccessfulPayments,
        totalTicketsSold,
        totalRefundsMinor,
        netRevenueMinor: Math.max(0, totalRevenueMinor - totalRefundsMinor),
        refundPendingCount,
        refundPendingMinor,
        refundFailedCount,
        refundFailedMinor,
        currency: summaryCurrency,
      },
      events: eventBreakdown,
    };
  }

  public async listOrganizerPaymentRecords(params: {
    organizerId: string;
    eventId?: string;
    status?: PaymentStatus;
    refundOnly?: boolean;
    search?: string;
    from?: Date;
    to?: Date;
    page: number;
    limit: number;
  }): Promise<{ records: OrganizerPaymentRecordDto[]; meta: PaginationMeta }> {
    if (params.eventId) {
      await this.assertOrganizerOwnsEvent(params.organizerId, params.eventId);
    }

    const search = params.search?.trim();
    const where: Prisma.PaymentWhereInput = {
      booking: {
        event: {
          organizerId: params.organizerId,
          archivedAt: null,
        },
        ...(params.eventId ? { eventId: params.eventId } : {}),
      },
      ...(params.from || params.to
        ? {
            createdAt: {
              ...(params.from ? { gte: params.from } : {}),
              ...(params.to ? { lte: params.to } : {}),
            },
          }
        : {}),
      ...(params.status
        ? { status: params.status as unknown as PrismaPaymentStatus }
        : params.refundOnly
          ? {
              status: {
                in: [
                  PrismaPaymentStatus.REFUND_PENDING,
                  PrismaPaymentStatus.REFUND_FAILED,
                  PrismaPaymentStatus.REFUNDED,
                ],
              },
            }
          : {}),
      ...(search
        ? {
            OR: [
              { providerOrderId: { contains: search, mode: 'insensitive' } },
              { providerPaymentId: { contains: search, mode: 'insensitive' } },
              { providerRefundId: { contains: search, mode: 'insensitive' } },
              { user: { email: { contains: search, mode: 'insensitive' } } },
              { user: { fullName: { contains: search, mode: 'insensitive' } } },
              { booking: { event: { title: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };

    const skip = (params.page - 1) * params.limit;
    const [rows, totalItems] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: {
          user: { select: { email: true, fullName: true } },
          booking: {
            select: {
              eventId: true,
              event: { select: { title: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: params.limit,
      }),
      this.prisma.payment.count({ where }),
    ]);

    const records: OrganizerPaymentRecordDto[] = rows.map((row) => ({
      id: row.id,
      bookingId: row.bookingId,
      eventId: row.booking.eventId,
      eventTitle: row.booking.event.title,
      customerName: row.user.fullName,
      customerEmail: row.user.email,
      amountMinor: row.amountMinor,
      refundedMinor: row.refundedMinor,
      currency: row.currency,
      status: row.status as unknown as PaymentStatus,
      provider: row.provider,
      providerOrderId: row.providerOrderId,
      providerPaymentId: row.providerPaymentId,
      providerRefundId: row.providerRefundId,
      refundReason: row.refundReason,
      failureReason: row.failureReason,
      succeededAt: row.succeededAt ? row.succeededAt.toISOString() : null,
      refundedAt: row.refundedAt ? row.refundedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));

    return {
      records,
      meta: {
        page: params.page,
        limit: params.limit,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / params.limit)),
      },
    };
  }
}
