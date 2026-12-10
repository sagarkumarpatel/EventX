import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiFetch, getAccessToken, setAccessToken } from './api-client';

describe('apiFetch', () => {
  afterEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
  });

  it('returns parsed ApiSuccessResponse on 2xx response and sends Bearer token when set', async () => {
    setAccessToken('jwt-token-123');

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: { status: 'ok', service: 'eventx-api' },
        requestId: 'req-1',
      }),
    });

    vi.stubGlobal('fetch', fetchMock);

    const result = await apiFetch<{ status: string; service: string }>(
      '/health',
      undefined,
      'http://localhost:4000/api/v1',
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:4000/api/v1/health',
      expect.objectContaining({
        credentials: 'include',
        headers: expect.objectContaining({
          Authorization: 'Bearer jwt-token-123',
        }),
      }),
    );
    expect(result.data).toEqual({ status: 'ok', service: 'eventx-api' });
  });

  it('throws ApiClientError with code and details on error response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Route not found',
        },
        requestId: 'req-2',
      }),
    });

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      apiFetch('/missing', undefined, 'http://localhost:4000/api/v1'),
    ).rejects.toMatchObject({
      name: 'ApiClientError',
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Route not found',
      requestId: 'req-2',
    } satisfies Partial<ApiClientError>);
  });

  it('performs single-flight silent refresh on 401 and retries concurrent requests once', async () => {
    setAccessToken('expired-token');

    let refreshCalls = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: { accessToken: 'fresh-token', expiresIn: '15m' },
          }),
        };
      }

      const headers = init?.headers as Record<string, string> | undefined;
      if (headers?.Authorization === 'Bearer expired-token') {
        return {
          ok: false,
          status: 401,
          json: async () => ({
            success: false,
            error: { code: 'UNAUTHORIZED', message: 'Expired' },
          }),
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { id: 'u1', email: 'user@eventx.test' },
        }),
      };
    });

    vi.stubGlobal('fetch', fetchMock);

    const [r1, r2] = await Promise.all([
      apiFetch<{ id: string }>('/users/me', undefined, 'http://localhost:4000/api/v1'),
      apiFetch<{ id: string }>('/users/me', undefined, 'http://localhost:4000/api/v1'),
    ]);

    expect(refreshCalls).toBe(1);
    expect(r1.data.id).toBe('u1');
    expect(r2.data.id).toBe('u1');
    expect(getAccessToken()).toBe('fresh-token');
  });

  it('clears access token when silent refresh fails', async () => {
    setAccessToken('expired-token');

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/refresh')) {
        return {
          ok: false,
          status: 401,
          json: async () => ({
            success: false,
            error: { code: 'UNAUTHORIZED', message: 'Invalid refresh token' },
          }),
        };
      }

      return {
        ok: false,
        status: 401,
        json: async () => ({
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Expired' },
        }),
      };
    });

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      apiFetch('/users/me', undefined, 'http://localhost:4000/api/v1'),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(getAccessToken()).toBeNull();
  });
});
