import type {
  AnalyticsOverviewDto,
  BookingTrendsResponseDto,
  CacheLookupStatus,
  EventPerformanceResponseDto,
  PaginationMeta,
} from '@eventx/shared-types';
import type { RedisCacheService } from '../../infrastructure/cache';
import { hashToken } from '../../shared/crypto';

export const ANALYTICS_NAMESPACE_VERSION_KEY = 'analytics:version';

export interface CachedEventPerformancePayload {
  performance: EventPerformanceResponseDto;
  meta: PaginationMeta;
}

export class AnalyticsCacheCoordinator {
  constructor(
    private readonly cache: RedisCacheService,
    private readonly ttlSeconds: number,
  ) {}

  private async buildKey(
    report: 'overview' | 'trends' | 'events',
    normalizedQuery: Record<string, unknown>,
  ): Promise<string> {
    const version = await this.cache.getNamespaceVersion(ANALYTICS_NAMESPACE_VERSION_KEY);
    const queryHash = hashToken(JSON.stringify(normalizedQuery));
    return `analytics:${report}:v${version}:${queryHash}`;
  }

  public async getOverview(normalizedQuery: Record<string, unknown>): Promise<{
    key: string;
    value: AnalyticsOverviewDto | null;
    cacheStatus: CacheLookupStatus;
  }> {
    const key = await this.buildKey('overview', normalizedQuery);
    const result = await this.cache.getJson<AnalyticsOverviewDto>(key);
    return { key, ...result };
  }

  public async setOverview(key: string, payload: AnalyticsOverviewDto): Promise<void> {
    await this.cache.setJson(key, payload, this.ttlSeconds);
  }

  public async getBookingTrends(normalizedQuery: Record<string, unknown>): Promise<{
    key: string;
    value: BookingTrendsResponseDto | null;
    cacheStatus: CacheLookupStatus;
  }> {
    const key = await this.buildKey('trends', normalizedQuery);
    const result = await this.cache.getJson<BookingTrendsResponseDto>(key);
    return { key, ...result };
  }

  public async setBookingTrends(key: string, payload: BookingTrendsResponseDto): Promise<void> {
    await this.cache.setJson(key, payload, this.ttlSeconds);
  }

  public async getEventPerformance(normalizedQuery: Record<string, unknown>): Promise<{
    key: string;
    value: CachedEventPerformancePayload | null;
    cacheStatus: CacheLookupStatus;
  }> {
    const key = await this.buildKey('events', normalizedQuery);
    const result = await this.cache.getJson<CachedEventPerformancePayload>(key);
    return { key, ...result };
  }

  public async setEventPerformance(
    key: string,
    payload: CachedEventPerformancePayload,
  ): Promise<void> {
    await this.cache.setJson(key, payload, this.ttlSeconds);
  }

  public async invalidateAll(): Promise<void> {
    await this.cache.bumpNamespaceVersion(ANALYTICS_NAMESPACE_VERSION_KEY);
  }
}
