export interface PaginationMeta {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: PaginationMeta;
  requestId?: string;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
  };
  requestId?: string;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export type DependencyStatus = 'up' | 'down' | 'not_configured';

export type CacheLookupStatus = 'HIT' | 'MISS' | 'BYPASS';

export interface CacheStatsDto {
  hits: number;
  misses: number;
  bypasses: number;
  sets: number;
  invalidations: number;
  hitRate: number;
}

export interface ReadinessStatusResponse {
  status: 'ok' | 'degraded' | 'draining';
  timestamp: string;
  uptimeSeconds: number;
  checks: {
    postgres: DependencyStatus;
    redis: DependencyStatus;
    rabbitmq: DependencyStatus;
  };
}
