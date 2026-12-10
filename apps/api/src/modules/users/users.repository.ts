import type { PrismaClient } from '../../generated/prisma';
import type { SafeUserRecord, UserWithPasswordRecord } from './users.types';

const safeUserSelect = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

export class UsersRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async findSafeById(id: string): Promise<SafeUserRecord | null> {
    return this.prisma.user.findUnique({
      where: { id },
      select: safeUserSelect,
    });
  }

  public async findWithPasswordById(id: string): Promise<UserWithPasswordRecord | null> {
    return this.prisma.user.findUnique({
      where: { id },
      select: {
        ...safeUserSelect,
        passwordHash: true,
      },
    });
  }

  public async updateUser(
    id: string,
    data: { fullName?: string; passwordHash?: string },
  ): Promise<SafeUserRecord> {
    return this.prisma.user.update({
      where: { id },
      data,
      select: safeUserSelect,
    });
  }

  public async listPaginated(
    page: number,
    limit: number,
  ): Promise<{ items: SafeUserRecord[]; totalItems: number }> {
    const skip = (page - 1) * limit;
    const [items, totalItems] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        select: safeUserSelect,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.user.count(),
    ]);

    return { items, totalItems };
  }
}
