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

export interface OrganizerRevenueSummaryDto {
  totalRevenueMinor: number;
  totalSuccessfulPayments: number;
  totalTicketsSold: number;
  totalRefundsMinor: number;
  netRevenueMinor: number;
  refundPendingCount: number;
  refundPendingMinor: number;
  refundFailedCount: number;
  refundFailedMinor: number;
  currency: string;
}

export interface OrganizerEventRevenueDto {
  eventId: string;
  title: string;
  category: string;
  status: string;
  startsAt: string;
  endsAt: string;
  venueName: string | null;
  venueCity: string | null;
  ticketsSold: number;
  successfulPaymentsCount: number;
  grossRevenueMinor: number;
  totalRefundedMinor: number;
  netRevenueMinor: number;
  refundPendingCount: number;
  refundFailedCount: number;
  currency: string;
}

export interface OrganizerRevenueOverviewDto {
  summary: OrganizerRevenueSummaryDto;
  events: OrganizerEventRevenueDto[];
}

export interface OrganizerPaymentRecordDto {
  id: string;
  bookingId: string;
  eventId: string;
  eventTitle: string;
  customerName: string;
  customerEmail: string;
  amountMinor: number;
  refundedMinor: number;
  currency: string;
  status: PaymentStatus;
  provider: string;
  providerOrderId: string;
  providerPaymentId: string | null;
  providerRefundId: string | null;
  refundReason: string | null;
  failureReason: string | null;
  succeededAt: string | null;
  refundedAt: string | null;
  createdAt: string;
}
