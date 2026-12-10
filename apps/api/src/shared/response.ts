import type { Response } from 'express';
import type { ApiSuccessResponse, PaginationMeta } from '@eventx/shared-types';

export function sendSuccess<T>(
  res: Response,
  data: T,
  statusCode = 200,
  meta?: PaginationMeta,
): Response<ApiSuccessResponse<T>> {
  const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : undefined;

  const body: ApiSuccessResponse<T> = {
    success: true,
    data,
    ...(meta ? { meta } : {}),
    ...(requestId ? { requestId } : {}),
  };

  return res.status(statusCode).json(body);
}
