export interface AnalyticsFilters {
  from?: Date;
  to?: Date;
  eventId?: string;
}

export interface EventPerformanceFilters extends AnalyticsFilters {
  page: number;
  limit: number;
}
