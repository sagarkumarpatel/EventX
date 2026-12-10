import crypto from 'node:crypto';
import { Prisma, type PrismaClient } from '../../generated/prisma';
import { ConflictError } from '../../shared/errors';
import type { SafeUserRecord, UserWithPasswordRecord } from '../users/users.types';
import type { RequestMetadata } from './auth.types';

const safeUserSelect = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

interface LockedRefreshTokenRow {
  id: string;
  user_id: string;
  family_id: string;
  expires_at: Date;
  revoked_at: Date | null;
}

export type RotateTokenOutcome =
  | { status: 'not_found' }
  | { status: 'reused'; userId: string; familyId: string }
  | { status: 'expired' }
  | { status: 'inactive' }
  | { status: 'rotated'; user: SafeUserRecord };

export class AuthRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async findUserByEmail(email: string): Promise<UserWithPasswordRecord | null> {
    return this.prisma.user.findUnique({
      where: { email },
      select: {
        ...safeUserSelect,
        passwordHash: true,
      },
    });
  }

  public async createUserWithRefreshToken(params: {
    email: string;
    passwordHash: string;
    fullName: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
    metadata: RequestMetadata;
  }): Promise<SafeUserRecord> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: params.email,
            passwordHash: params.passwordHash,
            fullName: params.fullName,
          },
          select: safeUserSelect,
        });

        await tx.refreshToken.create({
          data: {
            userId: user.id,
            tokenHash: params.tokenHash,
            familyId: params.familyId,
            expiresAt: params.expiresAt,
            userAgent: params.metadata.userAgent,
            ipAddress: params.metadata.ipAddress,
          },
        });

        return user;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictError('An account with this email already exists');
      }
      throw err;
    }
  }

  public async createRefreshToken(params: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
    metadata: RequestMetadata;
  }): Promise<void> {
    await this.prisma.refreshToken.create({
      data: {
        userId: params.userId,
        tokenHash: params.tokenHash,
        familyId: params.familyId,
        expiresAt: params.expiresAt,
        userAgent: params.metadata.userAgent,
        ipAddress: params.metadata.ipAddress,
      },
    });
  }

  public async rotateRefreshToken(params: {
    tokenHash: string;
    newTokenHash: string;
    newExpiresAt: Date;
    metadata: RequestMetadata;
  }): Promise<RotateTokenOutcome> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedRefreshTokenRow[]>`
        SELECT id, user_id, family_id, expires_at, revoked_at
        FROM refresh_tokens
        WHERE token_hash = ${params.tokenHash}
        FOR UPDATE
      `;

      const current = rows[0];
      if (!current) {
        return { status: 'not_found' };
      }

      const now = new Date();

      if (current.revoked_at !== null) {
        await tx.refreshToken.updateMany({
          where: {
            familyId: current.family_id,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
          },
        });
        return {
          status: 'reused',
          userId: current.user_id,
          familyId: current.family_id,
        };
      }

      if (current.expires_at <= now) {
        await tx.refreshToken.update({
          where: { id: current.id },
          data: { revokedAt: now },
        });
        return { status: 'expired' };
      }

      const user = await tx.user.findUnique({
        where: { id: current.user_id },
        select: safeUserSelect,
      });

      if (!user || !user.isActive) {
        await tx.refreshToken.updateMany({
          where: {
            familyId: current.family_id,
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
        return { status: 'inactive' };
      }

      const newTokenId = crypto.randomUUID();
      await tx.refreshToken.create({
        data: {
          id: newTokenId,
          userId: user.id,
          tokenHash: params.newTokenHash,
          familyId: current.family_id,
          expiresAt: params.newExpiresAt,
          userAgent: params.metadata.userAgent,
          ipAddress: params.metadata.ipAddress,
        },
      });

      await tx.refreshToken.update({
        where: { id: current.id },
        data: {
          revokedAt: now,
          replacedById: newTokenId,
        },
      });

      return { status: 'rotated', user };
    });
  }

  public async revokeByTokenHash(tokenHash: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: {
        tokenHash,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }
}
