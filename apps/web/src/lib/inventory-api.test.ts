import { SeatStatus, type EventSeatDto } from '@eventx/shared-types';
import { describe, expect, it } from 'vitest';
import {
  buildSeatAvailabilityQueryString,
  computeSelectionSummary,
  extractDistinctSections,
  formatMinorCurrency,
  groupSeatsBySectionAndRow,
  setEventPricingFormSchema,
} from './inventory-api';

function makeSeat(overrides: Partial<EventSeatDto>): EventSeatDto {
  return {
    id: overrides.id ?? 'seat-1',
    eventId: 'evt-1',
    venueSeatId: 'vs-1',
    section: overrides.section ?? 'Main',
    rowLabel: overrides.rowLabel ?? 'A',
    seatNumber: overrides.seatNumber ?? '1',
    seatCategory: overrides.seatCategory ?? 'STANDARD',
    status: overrides.status ?? SeatStatus.AVAILABLE,
    priceMinor: overrides.priceMinor ?? 5000,
    currency: overrides.currency ?? 'USD',
    holdExpiresAt: null,
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
}

describe('inventory API helpers', () => {
  it('builds seat availability query strings cleanly', () => {
    expect(buildSeatAvailabilityQueryString()).toBe('');
    expect(buildSeatAvailabilityQueryString({})).toBe('');
    expect(
      buildSeatAvailabilityQueryString({ status: SeatStatus.AVAILABLE, section: '  Front  ' }),
    ).toBe('?status=AVAILABLE&section=Front');
  });

  it('formats minor currency amounts cleanly across currencies', () => {
    expect(formatMinorCurrency(7500, 'usd')).toBe('$75.00');
    expect(formatMinorCurrency(1299, 'USD')).toBe('$12.99');
    expect(formatMinorCurrency(1500, 'JPY')).toContain('1,500');
  });

  it('extracts and groups seats naturally by section, row, and seat number', () => {
    const seats = [
      makeSeat({ id: 's10', section: 'Balcony', rowLabel: 'B', seatNumber: '10' }),
      makeSeat({ id: 's2', section: 'Balcony', rowLabel: 'B', seatNumber: '2' }),
      makeSeat({ id: 's1', section: 'Balcony', rowLabel: 'B', seatNumber: '1' }),
      makeSeat({ id: 'a1', section: 'Arena', rowLabel: '1', seatNumber: '5' }),
    ];

    expect(extractDistinctSections(seats)).toEqual(['Arena', 'Balcony']);

    const grouped = groupSeatsBySectionAndRow(seats);
    expect(grouped.map((g) => g.section)).toEqual(['Arena', 'Balcony']);
    expect(grouped[1]!.rows[0]!.seats.map((s) => s.seatNumber)).toEqual(['1', '2', '10']);
  });

  it('computes selection totals in exact minor integer units', () => {
    const seats = [
      makeSeat({ id: 's1', priceMinor: 1999, currency: 'USD' }),
      makeSeat({ id: 's2', priceMinor: 2501, currency: 'USD' }),
      makeSeat({ id: 's3', priceMinor: 5000, currency: 'INR' }),
    ];

    expect(computeSelectionSummary(seats, new Set(['s1', 's2']))).toEqual({
      count: 2,
      totalMinor: 4500,
      currency: 'USD',
      mixedCurrency: false,
    });

    expect(computeSelectionSummary(seats, ['s1', 's3'])).toEqual({
      count: 2,
      totalMinor: 6999,
      currency: 'USD',
      mixedCurrency: true,
    });
  });

  it('validates pricing tier form schema strictly', () => {
    const valid = setEventPricingFormSchema.safeParse({
      tiers: [{ seatCategory: 'VIP', priceMinor: '15000', currency: 'usd' }],
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.tiers[0]!.currency).toBe('USD');
      expect(valid.data.tiers[0]!.priceMinor).toBe(15000);
    }

    const decimal = setEventPricingFormSchema.safeParse({
      tiers: [{ seatCategory: 'VIP', priceMinor: '150.5', currency: 'USD' }],
    });
    expect(decimal.success).toBe(false);

    const badCurrency = setEventPricingFormSchema.safeParse({
      tiers: [{ seatCategory: 'VIP', priceMinor: '1500', currency: 'US' }],
    });
    expect(badCurrency.success).toBe(false);
  });
});
