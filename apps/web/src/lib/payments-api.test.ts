import { PaymentStatus, type PaymentDto } from '@eventx/shared-types';
import { describe, expect, it } from 'vitest';
import {
  buildPaymentsQueryString,
  findLatestAttemptForBooking,
  getPaymentStatusBadgeClass,
  refundFormSchema,
} from './payments-api';

function makePayment(overrides: Partial<PaymentDto>): PaymentDto {
  return {
    id: overrides.id ?? 'pay-1',
    bookingId: 'book-1',
    userId: 'user-1',
    provider: 'sandbox',
    providerOrderId: 'sb_ord_1',
    providerPaymentId: 'sb_pay_1',
    status: overrides.status ?? PaymentStatus.PROCESSING,
    amountMinor: 8500,
    currency: 'USD',
    attemptNumber: overrides.attemptNumber ?? 1,
    checkoutUrl: null,
    failureReason: null,
    refundedMinor: 0,
    refundReason: null,
    providerRefundId: null,
    succeededAt: null,
    failedAt: null,
    refundedAt: null,
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
  };
}

describe('payments API helpers', () => {
  it('builds query strings omitting empty filters', () => {
    expect(buildPaymentsQueryString()).toBe('');
    expect(
      buildPaymentsQueryString({
        status: PaymentStatus.SUCCEEDED,
        bookingId: 'book-123',
        page: 2,
        limit: 10,
      }),
    ).toBe('?status=SUCCEEDED&bookingId=book-123&page=2&limit=10');
  });

  it('selects the highest attemptNumber payment for a booking', () => {
    expect(findLatestAttemptForBooking([])).toBeNull();
    const first = makePayment({ id: 'p1', attemptNumber: 1, status: PaymentStatus.FAILED });
    const second = makePayment({ id: 'p2', attemptNumber: 2, status: PaymentStatus.PROCESSING });
    expect(findLatestAttemptForBooking([first, second])?.id).toBe('p2');
  });

  it('maps statuses to distinct visual classes and validates refund reasons', () => {
    expect(getPaymentStatusBadgeClass(PaymentStatus.SUCCEEDED)).toContain('emerald');
    expect(getPaymentStatusBadgeClass(PaymentStatus.REFUNDED)).toContain('indigo');
    expect(refundFormSchema.safeParse({ reason: 'ok' }).success).toBe(false);
    expect(refundFormSchema.safeParse({ reason: 'Schedule conflict' }).success).toBe(true);
  });
});
