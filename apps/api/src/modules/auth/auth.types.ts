import type { AuthSessionDto, RefreshTokenResponseDto } from '@eventx/shared-types';

export const REFRESH_COOKIE_NAME = 'eventx_refresh_token';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export interface RequestMetadata {
  userAgent?: string;
  ipAddress?: string;
}

export interface AuthSessionResult {
  session: AuthSessionDto;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface RefreshRotationResult {
  response: RefreshTokenResponseDto;
  refreshToken: string;
  refreshExpiresAt: Date;
}
