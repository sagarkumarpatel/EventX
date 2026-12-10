import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorDetail, ApiErrorResponse } from '@eventx/shared-types';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { AppError, BadRequestError, NotFoundError } from '../shared/errors';

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError(`Route ${req.method} ${req.originalUrl} not found`));
}

interface HttpBodyParserSyntaxError extends SyntaxError {
  status?: number;
  type?: string;
}

function isJsonSyntaxError(err: unknown): err is HttpBodyParserSyntaxError {
  return (
    err instanceof SyntaxError &&
    'status' in err &&
    (err as HttpBodyParserSyntaxError).status === 400
  );
}

function formatZodIssues(error: ZodError): ApiErrorDetail[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || undefined,
    message: issue.message,
  }));
}

export function createErrorHandler(logger: Logger, isProduction: boolean) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : undefined;

    let statusCode = 500;
    let code = 'INTERNAL_SERVER_ERROR';
    let message = 'An unexpected error occurred';
    let details: ApiErrorDetail[] | undefined;

    if (err instanceof AppError) {
      statusCode = err.statusCode;
      code = err.code;
      message = err.message;
      details = err.details;
    } else if (err instanceof ZodError) {
      const validationErr = new BadRequestError('Validation failed', formatZodIssues(err));
      statusCode = validationErr.statusCode;
      code = validationErr.code;
      message = validationErr.message;
      details = validationErr.details;
    } else if (isJsonSyntaxError(err)) {
      statusCode = 400;
      code = 'INVALID_JSON';
      message = 'Malformed JSON request body';
    }

    if (statusCode >= 500) {
      logger.error(
        {
          err: err instanceof Error ? err : { value: String(err) },
          requestId,
          method: req.method,
          path: req.originalUrl,
        },
        'Unhandled server error',
      );
      if (isProduction) {
        message = 'An unexpected error occurred';
        details = undefined;
      }
    } else {
      logger.warn(
        {
          code,
          statusCode,
          requestId,
          method: req.method,
          path: req.originalUrl,
        },
        message,
      );
    }

    const body: ApiErrorResponse = {
      success: false,
      error: {
        code,
        message,
        ...(details && details.length > 0 ? { details } : {}),
      },
      ...(requestId ? { requestId } : {}),
    };

    res.status(statusCode).json(body);
  };
}
