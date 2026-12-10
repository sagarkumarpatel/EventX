import type { CookieOptions, NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../shared/response';
import { loginSchema, registerSchema } from './auth.schema';
import type { AuthService } from './auth.service';
import { REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH, type RequestMetadata } from './auth.types';

function extractMetadata(req: Request): RequestMetadata {
  const userAgent = req.header('user-agent')?.slice(0, 512);
  const ipAddress = req.ip?.slice(0, 64);
  return { userAgent, ipAddress };
}

function readRefreshCookie(req: Request): string | undefined {
  const raw = req.cookies?.[REFRESH_COOKIE_NAME];
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}

export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly isProduction: boolean,
  ) {}

  private buildRefreshCookieOptions(expires?: Date): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.isProduction,
      path: REFRESH_COOKIE_PATH,
      ...(expires ? { expires } : {}),
    };
  }

  public register = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const input = registerSchema.parse(req.body);
      const result = await this.authService.register(input, extractMetadata(req));

      res.cookie(
        REFRESH_COOKIE_NAME,
        result.refreshToken,
        this.buildRefreshCookieOptions(result.refreshExpiresAt),
      );
      sendSuccess(res, result.session, 201);
    } catch (error) {
      next(error);
    }
  };

  public login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const input = loginSchema.parse(req.body);
      const result = await this.authService.login(input, extractMetadata(req));

      res.cookie(
        REFRESH_COOKIE_NAME,
        result.refreshToken,
        this.buildRefreshCookieOptions(result.refreshExpiresAt),
      );
      sendSuccess(res, result.session, 200);
    } catch (error) {
      next(error);
    }
  };

  public refresh = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawToken = readRefreshCookie(req);
      const result = await this.authService.refresh(rawToken, extractMetadata(req));

      res.cookie(
        REFRESH_COOKIE_NAME,
        result.refreshToken,
        this.buildRefreshCookieOptions(result.refreshExpiresAt),
      );
      sendSuccess(res, result.response, 200);
    } catch (error) {
      res.clearCookie(REFRESH_COOKIE_NAME, this.buildRefreshCookieOptions());
      next(error);
    }
  };

  public logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawToken = readRefreshCookie(req);
      await this.authService.logout(rawToken);
      res.clearCookie(REFRESH_COOKIE_NAME, this.buildRefreshCookieOptions());
      sendSuccess(res, { loggedOut: true }, 200);
    } catch (error) {
      next(error);
    }
  };
}
