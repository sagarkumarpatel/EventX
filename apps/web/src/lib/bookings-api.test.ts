import { BookingStatus } from '@eventx/shared-types';
import { describe, expect, it } from 'vitest';
import {
  buildBookingsQueryString,
  formatCountdownSeconds,
  generateIdempotencyKey,
  getRemainingHoldSeconds,
} from './bookings-api';

describe('bookings API helpers', () => {
  it('builds booking history query strings omitting undefined values', () => {
    expect(buildBookingsQueryString()).toBe('');
    expect(
      buildBookingsQueryString({
        status: BookingStatus.PENDING_PAYMENT,
        page: 2,
        limit: 10,
      }),
    ).toBe('?status=PENDING_PAYMENT&page=2&limit=10');
  });

  it('computes remaining hold seconds clamped at zero and formats countdown MM:SS', () => {
    const baseMs = Date.parse('2026-12-10T12:00:00.000Z');
    const expiresIso = '2026-12-10T12:09:45.000Z';

    expect(getRemainingHoldSeconds(expiresIso, baseMs)).toBe(585);
    expect(formatCountdownSeconds(585)).toBe('09:45');
    expect(formatCountdownSeconds(0)).toBe('00:00');
    expect(getRemainingHoldSeconds('2026-12-10T11:55:00.000Z', baseMs)).toBe(0);
    expect(getRemainingHoldSeconds('not-a-date', baseMs)).toBe(0);
  });

  it('generates distinct non-empty idempotency keys of sufficient length', () => {
    const k1 = generateIdempotencyKey();
    const k2 = generateIdempotencyKey();
    expect(k1.length).toBeGreaterThanOrEqual(8);
    expect(k1).not.toBe(k2);
  });
});
