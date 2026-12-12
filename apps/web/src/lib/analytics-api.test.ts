import { describe, expect, it, vi } from 'vitest';
import * as apiClient from './api-client';
import {
  buildAnalyticsQueryString,
  fetchAnalyticsOverview,
  fetchAnalyticsTrends,
  fetchEventPerformance,
} from './analytics-api';

describe('analytics API client', () => {
  it('builds analytics query strings omitting empty filters', () => {
    expect(buildAnalyticsQueryString()).toBe('');
    expect(
      buildAnalyticsQueryString({
        from: '2026-12-01',
        to: '2026-12-11',
        eventId: ' ',
        page: 2,
        limit: 15,
      }),
    ).toBe('?from=2026-12-01&to=2026-12-11&page=2&limit=15');
  });

  it('calls overview, trends, and event performance endpoints with normalized queries', async () => {
    const spy = vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      success: true,
      data: {} as never,
      meta: { page: 1, limit: 10, totalItems: 0, totalPages: 1 },
    });

    await fetchAnalyticsOverview({ from: '2026-12-01', eventId: 'evt-1' });
    expect(spy).toHaveBeenCalledWith('/admin/reports/overview?from=2026-12-01&eventId=evt-1');

    await fetchAnalyticsTrends({ to: '2026-12-11' });
    expect(spy).toHaveBeenCalledWith('/admin/reports/trends?to=2026-12-11');

    await fetchEventPerformance({ page: 1, limit: 10 });
    expect(spy).toHaveBeenCalledWith('/admin/reports/events?page=1&limit=10');

    spy.mockRestore();
  });
});
