import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const MAX_REQUEST_ID_LENGTH = 128;

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingHeader = req.header('x-request-id')?.trim();
  const requestId =
    incomingHeader && incomingHeader.length > 0 && incomingHeader.length <= MAX_REQUEST_ID_LENGTH
      ? incomingHeader
      : crypto.randomUUID();

  req.id = requestId;
  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}
