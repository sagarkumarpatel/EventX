import type { AnalyticsOverviewDto } from '@eventx/shared-types';
import { describe, expect, it } from 'vitest';
import { RedisCacheService, type RedisCacheBackend } from '../../infrastructure/cache';
import { AnalyticsCacheCoordinator } from './analytics-cache';

function createMemoryBackend(): { backend: RedisCacheBackend; store: Map<string, string> } {
  const store = new Map<string, string>();
  const backend: RedisCacheBackend = {
    status: 'ready',
    get: async (key) => store.get(key) ?? null,
    set: async (key, value) => {
      store.set(key, value);
      return 'OK';
    },
    del: async (...keys) => {
      let deleted = 0;
      for (const k of keys) {
        if (store.delete(k)) deleted += 1;
      }
      return deleted;
    },
    incr: async (key) => {
      const current = Number.parseInt(store.get(key) ?? '1', 10);
      const next = (Number.isFinite(current) ? current : 1) + 1;
      store.set(key, String(next));
      return next;
    },
  };
  return { backend, store };
}

describe('AnalyticsCacheCoordinator', () => {
  it('caches analytics payloads by filter hash and invalidates via namespace version bump', async () => {
    const { backend } = createMemoryBackend();
    const cache = new RedisCacheService(backend);
    const coordinator = new AnalyticsCacheCoordinator(cache, 30);

    const sample: AnalyticsOverviewDto = {
      filters: { from: null, to: null, eventId: null },
      generatedAt: '2026-12-11T09:00:00.000Z',
      users: {
        totalUsers: 10,
        activeUsers: 9,
        inactiveUsers: 1,
        byRole: { CUSTOMER: 7, ORGANIZER: 2, ADMIN: 1 },
      },
      events: {
        totalEvents: 3,
        byStatus: { DRAFT: 1, PUBLISHED: 2, CANCELLED: 0 },
      },
      bookings: {
        totalBookings: 5,
        confirmedBookings: 3,
        pendingPaymentBookings: 1,
        cancelledBookings: 1,
        expiredBookings: 0,
        totalSeatsBooked: 8,
        byStatus: { PENDING_PAYMENT: 1, CONFIRMED: 3, REFUND_PENDING: 0, CANCELLED: 1, EXPIRED: 0 },
      },
      revenue: {
        grossRevenueMinor: 15000,
        refundedMinor: 0,
        netRevenueMinor: 15000,
        succeededCount: 3,
        failedCount: 0,
        refundedCount: 0,
        byCurrency: [],
        byStatus: [],
      },
    };

    const first = await coordinator.getOverview({ from: null, to: null, eventId: null });
    expect(first.cacheStatus).toBe('MISS');
    expect(first.value).toBeNull();

    await coordinator.setOverview(first.key, sample);

    const hit = await coordinator.getOverview({ from: null, to: null, eventId: null });
    expect(hit.cacheStatus).toBe('HIT');
    expect(hit.value?.revenue.netRevenueMinor).toBe(15000);

    await coordinator.invalidateAll();

    const afterInvalidate = await coordinator.getOverview({ from: null, to: null, eventId: null });
    expect(afterInvalidate.cacheStatus).toBe('MISS');
    expect(afterInvalidate.key).not.toBe(first.key);
  });

  it('fails open with BYPASS when Redis is unconfigured', async () => {
    const cache = new RedisCacheService(undefined);
    const coordinator = new AnalyticsCacheCoordinator(cache, 30);

    const lookup = await coordinator.getBookingTrends({
      from: '2026-12-01',
      to: null,
      eventId: null,
    });
    expect(lookup.cacheStatus).toBe('BYPASS');
    expect(lookup.value).toBeNull();
  });
});
