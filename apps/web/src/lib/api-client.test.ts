import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiFetch } from './api-client';

describe('apiFetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns parsed ApiSuccessResponse on 2xx response', async () => {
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
      expect.objectContaining({ credentials: 'include' }),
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
});
