import type {
  AnalyticsOverviewDto,
  BookingTrendsResponseDto,
  CacheLookupStatus,
  EventPerformanceResponseDto,
  PaginationMeta,
} from '@eventx/shared-types';
import type { AnalyticsCacheCoordinator } from './analytics-cache';
import type { AnalyticsRepository } from './analytics.repository';
import type { AnalyticsFilters, EventPerformanceFilters } from './analytics.types';

function serializeFilters(filters: AnalyticsFilters): {
  from: string | null;
  to: string | null;
  eventId: string | null;
} {
  return {
    from: filters.from ? filters.from.toISOString() : null,
    to: filters.to ? filters.to.toISOString() : null,
    eventId: filters.eventId ?? null,
  };
}

export class AnalyticsService {
  constructor(
    private readonly analyticsRepo: AnalyticsRepository,
    private readonly analyticsCache?: AnalyticsCacheCoordinator,
  ) {}

  public async getOverview(filters: AnalyticsFilters): Promise<{
    overview: AnalyticsOverviewDto;
    cacheStatus: CacheLookupStatus;
  }> {
    const normalizedKey = serializeFilters(filters);

    if (this.analyticsCache) {
      const cached = await this.analyticsCache.getOverview(normalizedKey);
      if (cached.value) {
        return { overview: cached.value, cacheStatus: cached.cacheStatus };
      }

      const overview = await this.analyticsRepo.fetchOverview(filters);
      await this.analyticsCache.setOverview(cached.key, overview);
      return { overview, cacheStatus: cached.cacheStatus };
    }

    const overview = await this.analyticsRepo.fetchOverview(filters);
    return { overview, cacheStatus: 'BYPASS' };
  }

  public async getBookingTrends(filters: AnalyticsFilters): Promise<{
    trends: BookingTrendsResponseDto;
    cacheStatus: CacheLookupStatus;
  }> {
    const normalizedKey = serializeFilters(filters);

    if (this.analyticsCache) {
      const cached = await this.analyticsCache.getBookingTrends(normalizedKey);
      if (cached.value) {
        return { trends: cached.value, cacheStatus: cached.cacheStatus };
      }

      const points = await this.analyticsRepo.fetchBookingTrends(filters);
      const trends: BookingTrendsResponseDto = {
        filters: normalizedKey,
        points,
      };
      await this.analyticsCache.setBookingTrends(cached.key, trends);
      return { trends, cacheStatus: cached.cacheStatus };
    }

    const points = await this.analyticsRepo.fetchBookingTrends(filters);
    return {
      trends: {
        filters: normalizedKey,
        points,
      },
      cacheStatus: 'BYPASS',
    };
  }

  public async getEventPerformance(filters: EventPerformanceFilters): Promise<{
    performance: EventPerformanceResponseDto;
    meta: PaginationMeta;
    cacheStatus: CacheLookupStatus;
  }> {
    const appliedFilters = {
      ...serializeFilters(filters),
      page: filters.page,
      limit: filters.limit,
    };

    if (this.analyticsCache) {
      const cached = await this.analyticsCache.getEventPerformance(appliedFilters);
      if (cached.value) {
        return {
          performance: cached.value.performance,
          meta: cached.value.meta,
          cacheStatus: cached.cacheStatus,
        };
      }

      const { items, meta } = await this.analyticsRepo.fetchEventPerformance(filters);
      const performance: EventPerformanceResponseDto = {
        filters: appliedFilters,
        items,
      };
      await this.analyticsCache.setEventPerformance(cached.key, { performance, meta });
      return { performance, meta, cacheStatus: cached.cacheStatus };
    }

    const { items, meta } = await this.analyticsRepo.fetchEventPerformance(filters);
    return {
      performance: {
        filters: appliedFilters,
        items,
      },
      meta,
      cacheStatus: 'BYPASS',
    };
  }
}
