import type {
  ApiErrorDetail,
  ApiErrorResponse,
  ApiSuccessResponse,
  ReadinessStatusResponse,
  RefreshTokenResponseDto,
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

let inMemoryAccessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

const SKIP_REFRESH_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout'];

function shouldAttemptRefresh(path: string, status: number): boolean {
  if (status !== 401) {
    return false;
  }
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return !SKIP_REFRESH_PATHS.some((skip) => normalized.startsWith(skip));
}

export async function refreshAccessTokenSingleFlight(
  baseUrl = getPublicEnv().NEXT_PUBLIC_API_URL,
): Promise<string | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const normalizedBase = baseUrl.replace(/\/+$/, '');
      const response = await fetch(`${normalizedBase}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });

      if (!response.ok) {
        setAccessToken(null);
        return null;
      }

      const payload = (await response.json()) as ApiSuccessResponse<RefreshTokenResponseDto>;
      if (!payload.success || !payload.data.accessToken) {
        setAccessToken(null);
        return null;
      }

      setAccessToken(payload.data.accessToken);
      return payload.data.accessToken;
    } catch {
      setAccessToken(null);
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export interface ApiFetchOptions extends RequestInit {
  skipAuthRefresh?: boolean;
}

export async function apiFetch<T>(
  path: string,
  init?: ApiFetchOptions,
  baseUrl = getPublicEnv().NEXT_PUBLIC_API_URL,
): Promise<ApiSuccessResponse<T>> {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const { skipAuthRefresh = false, ...fetchInit } = init ?? {};

  const buildHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (fetchInit.headers) {
      const incoming = new Headers(fetchInit.headers);
      incoming.forEach((value, key) => {
        headers[key] = value;
      });
    }

    if (inMemoryAccessToken && !headers['Authorization'] && !headers['authorization']) {
      headers['Authorization'] = `Bearer ${inMemoryAccessToken}`;
    }

    return headers;
  };

  let response = await fetch(`${normalizedBase}${normalizedPath}`, {
    ...fetchInit,
    headers: buildHeaders(),
    credentials: 'include',
  });

  if (!skipAuthRefresh && shouldAttemptRefresh(normalizedPath, response.status)) {
    const nextToken = await refreshAccessTokenSingleFlight(baseUrl);
    if (nextToken) {
      response = await fetch(`${normalizedBase}${normalizedPath}`, {
        ...fetchInit,
        headers: buildHeaders(),
        credentials: 'include',
      });
    }
  }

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
  const res = await apiFetch<LivenessPayload>('/health', { skipAuthRefresh: true });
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
