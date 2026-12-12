import type {
  AnalyticsFilterQueryDto,
  AnalyticsOverviewDto,
  BookingTrendsResponseDto,
  EventPerformanceQueryDto,
  EventPerformanceResponseDto,
  PaginationMeta,
} from '@eventx/shared-types';
import { apiFetch } from './api-client';

export function buildAnalyticsQueryString(query: EventPerformanceQueryDto = {}): string {
  const params = new URLSearchParams();
  if (query.from?.trim()) params.set('from', query.from.trim());
  if (query.to?.trim()) params.set('to', query.to.trim());
  if (query.eventId?.trim()) params.set('eventId', query.eventId.trim());
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchAnalyticsOverview(
  query: AnalyticsFilterQueryDto = {},
): Promise<AnalyticsOverviewDto> {
  const qs = buildAnalyticsQueryString(query);
  const res = await apiFetch<AnalyticsOverviewDto>(`/admin/reports/overview${qs}`);
  return res.data;
}

export async function fetchAnalyticsTrends(
  query: AnalyticsFilterQueryDto = {},
): Promise<BookingTrendsResponseDto> {
  const qs = buildAnalyticsQueryString(query);
  const res = await apiFetch<BookingTrendsResponseDto>(`/admin/reports/trends${qs}`);
  return res.data;
}

export async function fetchEventPerformance(
  query: EventPerformanceQueryDto = {},
): Promise<{ performance: EventPerformanceResponseDto; meta?: PaginationMeta }> {
  const qs = buildAnalyticsQueryString(query);
  const res = await apiFetch<EventPerformanceResponseDto>(`/admin/reports/events${qs}`);
  return { performance: res.data, meta: res.meta };
}
