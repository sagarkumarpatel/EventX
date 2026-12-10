import { describe, expect, it } from 'vitest';
import { BookingStatus, EventStatus, PaymentStatus, SeatStatus, UserRole } from './index';

describe('@eventx/shared-types', () => {
  it('exposes canonical domain enums', () => {
    expect(Object.values(UserRole)).toEqual(['CUSTOMER', 'ORGANIZER', 'ADMIN']);
    expect(Object.values(EventStatus)).toEqual(['DRAFT', 'PUBLISHED', 'CANCELLED']);
    expect(Object.values(SeatStatus)).toEqual(['AVAILABLE', 'HELD', 'BOOKED', 'BLOCKED']);
    expect(Object.values(BookingStatus)).toEqual([
      'PENDING_PAYMENT',
      'CONFIRMED',
      'CANCELLED',
      'EXPIRED',
    ]);
    expect(Object.values(PaymentStatus)).toEqual([
      'PENDING',
      'PROCESSING',
      'SUCCEEDED',
      'FAILED',
      'REFUNDED',
    ]);
  });
});
