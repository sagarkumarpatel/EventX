import type {
  BookingStatus,
  PaymentBookingSummaryDto,
  PaymentDto,
  PaymentStatus,
} from '@eventx/shared-types';
import type { Prisma } from '../../generated/prisma';

export const paymentDetailInclude = {
  booking: {
    select: {
      id: true,
      eventId: true,
      status: true,
      totalMinor: true,
      currency: true,
      expiresAt: true,
      event: {
        select: {
          id: true,
          title: true,
          slug: true,
          startsAt: true,
        },
      },
    },
  },
} satisfies Prisma.PaymentInclude;

export type PaymentWithBookingRecord = Prisma.PaymentGetPayload<{
  include: typeof paymentDetailInclude;
}>;

export interface CreatePaymentOrderResult {
  replayed: boolean;
  statusCode: number;
  payment: PaymentDto;
}

export interface PaymentVerificationResponse {
  payment: PaymentDto;
  providerStatus: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
  synchronized: boolean;
}

export function toPaymentDto(record: PaymentWithBookingRecord): PaymentDto {
  const bookingSummary: PaymentBookingSummaryDto | undefined = record.booking
    ? {
        id: record.booking.id,
        eventId: record.booking.eventId,
        status: record.booking.status as unknown as BookingStatus,
        totalMinor: record.booking.totalMinor,
        currency: record.booking.currency,
        expiresAt: record.booking.expiresAt.toISOString(),
        event: record.booking.event
          ? {
              id: record.booking.event.id,
              title: record.booking.event.title,
              slug: record.booking.event.slug,
              startsAt: record.booking.event.startsAt.toISOString(),
            }
          : undefined,
      }
    : undefined;

  return {
    id: record.id,
    bookingId: record.bookingId,
    userId: record.userId,
    provider: record.provider,
    providerOrderId: record.providerOrderId,
    providerPaymentId: record.providerPaymentId,
    status: record.status as unknown as PaymentStatus,
    amountMinor: record.amountMinor,
    currency: record.currency,
    attemptNumber: record.attemptNumber,
    checkoutUrl: record.checkoutUrl,
    failureReason: record.failureReason,
    refundedMinor: record.refundedMinor,
    refundReason: record.refundReason,
    providerRefundId: record.providerRefundId,
    succeededAt: record.succeededAt ? record.succeededAt.toISOString() : null,
    failedAt: record.failedAt ? record.failedAt.toISOString() : null,
    refundedAt: record.refundedAt ? record.refundedAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    booking: bookingSummary,
  };
}
