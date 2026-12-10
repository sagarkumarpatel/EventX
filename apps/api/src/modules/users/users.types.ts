import type { UserProfile } from '@eventx/shared-types';
import { UserRole } from '@eventx/shared-types';
import type { UserRole as PrismaUserRole } from '../../generated/prisma';

export interface SafeUserRecord {
  id: string;
  email: string;
  fullName: string;
  role: PrismaUserRole;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserWithPasswordRecord extends SafeUserRecord {
  passwordHash: string;
}

export function toUserProfile(user: SafeUserRecord): UserProfile {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role as unknown as UserRole,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}
