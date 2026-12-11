import type { BookingStatus, PaymentStatus } from './enums';

export interface PaymentBookingSummaryDto {
  id: string;
  eventId: string;
  status: BookingStatus;
  totalMinor: number;
  currency: string;
  expiresAt: string;
  event?: {
    id: string;
    title: string;
    slug: string;
    startsAt: string;
  };
}

export interface PaymentDto {
  id: string;
  bookingId: string;
  userId: string;
  provider: string;
  providerOrderId: string;
  providerPaymentId: string | null;
  status: PaymentStatus;
  amountMinor: number;
  currency: string;
  attemptNumber: number;
  checkoutUrl: string | null;
  failureReason: string | null;
  refundedMinor: number;
  refundReason: string | null;
  providerRefundId: string | null;
  succeededAt: string | null;
  failedAt: string | null;
  refundedAt: string | null;
  createdAt: string;
  updatedAt: string;
  booking?: PaymentBookingSummaryDto;
}

export interface CreatePaymentOrderRequestDto {
  bookingId: string;
}

export interface ListPaymentsQueryDto {
  status?: PaymentStatus;
  bookingId?: string;
  page?: number;
  limit?: number;
}

export interface RefundPaymentRequestDto {
  reason: string;
}

export interface WebhookProcessingResultDto {
  received: boolean;
  deduplicated: boolean;
  providerEventId: string;
  paymentId?: string;
  bookingId?: string;
  outcome: string;
}
