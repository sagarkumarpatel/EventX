import crypto from 'node:crypto';
import type { Logger } from 'pino';
import { UserRole } from '@eventx/shared-types';
import { generateOpaqueToken, hashPassword, hashToken, verifyPassword } from '../../shared/crypto';
import { UnauthorizedError } from '../../shared/errors';
import { signAccessToken } from '../../shared/jwt';
import { toUserProfile } from '../users/users.types';
import type { AuthRepository } from './auth.repository';
import type { LoginInput, RegisterInput } from './auth.schema';
import type { AuthSessionResult, RefreshRotationResult, RequestMetadata } from './auth.types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
// Pre-computed dummy bcrypt hash so unknown-email login still runs constant-work bcrypt compare.
const DUMMY_PASSWORD_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8uW6e3z5P9xR7hA5cK3pQ8eY9mN2eG';

export interface AuthServiceConfig {
  jwtAccessSecret: string;
  jwtAccessTtl: string;
  refreshTokenTtlDays: number;
  bcryptRounds: number;
}

export class AuthService {
  constructor(
    private readonly authRepo: AuthRepository,
    private readonly config: AuthServiceConfig,
    private readonly logger: Logger,
  ) {}

  private computeRefreshExpiry(): Date {
    return new Date(Date.now() + this.config.refreshTokenTtlDays * MS_PER_DAY);
  }

  public async register(
    input: RegisterInput,
    metadata: RequestMetadata,
  ): Promise<AuthSessionResult> {
    const passwordHash = await hashPassword(input.password, this.config.bcryptRounds);
    const rawRefreshToken = generateOpaqueToken(32);
    const refreshExpiresAt = this.computeRefreshExpiry();

    const user = await this.authRepo.createUserWithRefreshToken({
      email: input.email,
      passwordHash,
      fullName: input.fullName,
      tokenHash: hashToken(rawRefreshToken),
      familyId: crypto.randomUUID(),
      expiresAt: refreshExpiresAt,
      metadata,
    });

    const accessToken = signAccessToken(
      { userId: user.id, role: user.role as unknown as UserRole },
      this.config.jwtAccessSecret,
      this.config.jwtAccessTtl,
    );

    return {
      session: {
        user: toUserProfile(user),
        accessToken,
        expiresIn: this.config.jwtAccessTtl,
      },
      refreshToken: rawRefreshToken,
      refreshExpiresAt,
    };
  }

  public async login(input: LoginInput, metadata: RequestMetadata): Promise<AuthSessionResult> {
    const user = await this.authRepo.findUserByEmail(input.email);
    const hashToCompare = user ? user.passwordHash : DUMMY_PASSWORD_HASH;
    const passwordValid = await verifyPassword(input.password, hashToCompare);

    if (!user || !user.isActive || !passwordValid) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const rawRefreshToken = generateOpaqueToken(32);
    const refreshExpiresAt = this.computeRefreshExpiry();

    await this.authRepo.createRefreshToken({
      userId: user.id,
      tokenHash: hashToken(rawRefreshToken),
      familyId: crypto.randomUUID(),
      expiresAt: refreshExpiresAt,
      metadata,
    });

    const accessToken = signAccessToken(
      { userId: user.id, role: user.role as unknown as UserRole },
      this.config.jwtAccessSecret,
      this.config.jwtAccessTtl,
    );

    return {
      session: {
        user: toUserProfile(user),
        accessToken,
        expiresIn: this.config.jwtAccessTtl,
      },
      refreshToken: rawRefreshToken,
      refreshExpiresAt,
    };
  }

  public async refresh(
    rawRefreshToken: string | undefined,
    metadata: RequestMetadata,
  ): Promise<RefreshRotationResult> {
    if (!rawRefreshToken) {
      throw new UnauthorizedError('Refresh token is required');
    }

    const nextRawRefreshToken = generateOpaqueToken(32);
    const nextExpiresAt = this.computeRefreshExpiry();

    const outcome = await this.authRepo.rotateRefreshToken({
      tokenHash: hashToken(rawRefreshToken),
      newTokenHash: hashToken(nextRawRefreshToken),
      newExpiresAt: nextExpiresAt,
      metadata,
    });

    if (outcome.status === 'reused') {
      this.logger.warn(
        { userId: outcome.userId, familyId: outcome.familyId },
        'Refresh token reuse detected; revoked entire token family',
      );
      throw new UnauthorizedError('Refresh token reuse detected; please sign in again');
    }

    if (outcome.status !== 'rotated') {
      throw new UnauthorizedError('Invalid or expired refresh token');
    }

    const accessToken = signAccessToken(
      { userId: outcome.user.id, role: outcome.user.role as unknown as UserRole },
      this.config.jwtAccessSecret,
      this.config.jwtAccessTtl,
    );

    return {
      response: {
        accessToken,
        expiresIn: this.config.jwtAccessTtl,
      },
      refreshToken: nextRawRefreshToken,
      refreshExpiresAt: nextExpiresAt,
    };
  }

  public async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) {
      return;
    }

    await this.authRepo.revokeByTokenHash(hashToken(rawRefreshToken));
  }
}
