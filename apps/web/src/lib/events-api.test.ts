import { describe, expect, it } from 'vitest';
import { buildEventsQueryString, buildPopularEventsQueryString } from './events-api';
import { generateSeatBatch } from './venues-api';

describe('events and venues API helpers', () => {
  it('builds URL query strings cleanly omitting empty filters', () => {
    expect(buildEventsQueryString({})).toBe('');
    expect(
      buildEventsQueryString({
        q: '  rock ',
        category: 'Music',
        city: '',
        page: 2,
        limit: 12,
      }),
    ).toBe('?q=rock&category=Music&page=2&limit=12');
    expect(buildPopularEventsQueryString()).toBe('');
    expect(buildPopularEventsQueryString(6)).toBe('?limit=6');
    expect(buildPopularEventsQueryString(99)).toBe('?limit=20');
  });

  it('generates sequential seat batch inputs', () => {
    const seats = generateSeatBatch({
      section: 'VIP',
      rowLabel: 'A',
      seatCount: 3,
      seatCategory: 'PREMIUM',
    });

    expect(seats).toEqual([
      { section: 'VIP', rowLabel: 'A', seatNumber: '1', seatCategory: 'PREMIUM' },
      { section: 'VIP', rowLabel: 'A', seatNumber: '2', seatCategory: 'PREMIUM' },
      { section: 'VIP', rowLabel: 'A', seatNumber: '3', seatCategory: 'PREMIUM' },
    ]);
  });
});
