import type {
  ApiErrorDetail,
  ApiErrorResponse,
  ApiSuccessResponse,
  ReadinessStatusResponse,
} from '@eventx/shared-types';
import { getPublicEnv } from '@/config/env';

export interface LivenessPayload {
  status: 'ok';
  service: string;
  timestamp: string;
  uptimeSeconds: number;
}

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: ApiErrorDetail[];
  public readonly requestId?: string;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: ApiErrorDetail[],
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
  baseUrl = getPublicEnv().NEXT_PUBLIC_API_URL,
): Promise<ApiSuccessResponse<T>> {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  const response = await fetch(`${normalizedBase}${normalizedPath}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
    credentials: 'include',
  });

  const payload = (await response.json()) as ApiSuccessResponse<T> | ApiErrorResponse;

  if (!response.ok || !payload.success) {
    if ('error' in payload) {
      throw new ApiClientError(
        response.status,
        payload.error.code,
        payload.error.message,
        payload.error.details,
        payload.requestId,
      );
    }

    throw new ApiClientError(response.status, 'HTTP_ERROR', `Request failed (${response.status})`);
  }

  return payload;
}

export async function fetchApiHealth(): Promise<LivenessPayload> {
  const res = await apiFetch<LivenessPayload>('/health');
  return res.data;
}

export async function fetchApiReadiness(): Promise<ReadinessStatusResponse> {
  const baseUrl = getPublicEnv().NEXT_PUBLIC_API_URL.replace(/\/+$/, '');
  const response = await fetch(`${baseUrl}/ready`, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
  });

  const payload = (await response.json()) as ApiSuccessResponse<ReadinessStatusResponse>;
  if (!payload || !payload.success) {
    throw new ApiClientError(response.status, 'READINESS_ERROR', 'Unable to read API readiness');
  }

  return payload.data;
}
