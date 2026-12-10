import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../shared/errors';
import { verifyAccessToken } from '../shared/jwt';

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }

  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2) {
    return null;
  }

  const [scheme, token] = parts;
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) {
    return null;
  }

  return token;
}

export function createAuthenticateMiddleware(jwtSecret: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req.header('authorization'));
    if (!token) {
      next(new UnauthorizedError('Missing or malformed Authorization header'));
      return;
    }

    try {
      const payload = verifyAccessToken(token, jwtSecret);
      req.user = {
        id: payload.sub,
        role: payload.role,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function createOptionalAuthenticateMiddleware(jwtSecret: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req.header('authorization'));
    if (!token) {
      next();
      return;
    }

    try {
      const payload = verifyAccessToken(token, jwtSecret);
      req.user = {
        id: payload.sub,
        role: payload.role,
      };
    } catch {
      // Optional auth ignores invalid/expired tokens and treats caller as anonymous
    }
    next();
  };
}
