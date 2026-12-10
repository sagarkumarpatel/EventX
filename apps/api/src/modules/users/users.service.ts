import type { PaginationMeta, UserProfile } from '@eventx/shared-types';
import { hashPassword, verifyPassword } from '../../shared/crypto';
import { NotFoundError, UnauthorizedError } from '../../shared/errors';
import type { UsersRepository } from './users.repository';
import type { UpdateProfileInput } from './users.schema';
import { toUserProfile } from './users.types';

export class UsersService {
  constructor(
    private readonly usersRepo: UsersRepository,
    private readonly bcryptRounds: number,
  ) {}

  public async getProfile(userId: string): Promise<UserProfile> {
    const user = await this.usersRepo.findSafeById(userId);
    if (!user || !user.isActive) {
      throw new NotFoundError('User not found');
    }
    return toUserProfile(user);
  }

  public async updateProfile(userId: string, input: UpdateProfileInput): Promise<UserProfile> {
    const existing = await this.usersRepo.findWithPasswordById(userId);
    if (!existing || !existing.isActive) {
      throw new NotFoundError('User not found');
    }

    const updateData: { fullName?: string; passwordHash?: string } = {};

    if (input.fullName !== undefined) {
      updateData.fullName = input.fullName;
    }

    if (input.currentPassword !== undefined && input.newPassword !== undefined) {
      const validCurrent = await verifyPassword(input.currentPassword, existing.passwordHash);
      if (!validCurrent) {
        throw new UnauthorizedError('Current password is incorrect');
      }
      updateData.passwordHash = await hashPassword(input.newPassword, this.bcryptRounds);
    }

    const updated = await this.usersRepo.updateUser(userId, updateData);
    return toUserProfile(updated);
  }

  public async listUsers(
    page: number,
    limit: number,
  ): Promise<{ users: UserProfile[]; meta: PaginationMeta }> {
    const { items, totalItems } = await this.usersRepo.listPaginated(page, limit);
    const totalPages = Math.max(1, Math.ceil(totalItems / limit));

    return {
      users: items.map(toUserProfile),
      meta: {
        page,
        limit,
        totalItems,
        totalPages,
      },
    };
  }
}
