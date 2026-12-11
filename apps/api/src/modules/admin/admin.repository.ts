import type {
  AdminAuditLogDto,
  AdminBookingSummaryDto,
  AdminEventSummaryDto,
  BookingStatus,
  EventStatus,
  PaginationMeta,
  UserProfile,
  UserRole,
} from '@eventx/shared-types';
import {
  BookingStatus as PrismaBookingStatus,
  EventStatus as PrismaEventStatus,
  type Prisma,
  type PrismaClient,
  type UserRole as PrismaUserRole,
} from '../../generated/prisma';
import { BadRequestError, NotFoundError } from '../../shared/errors';
import { toUserProfile } from '../users/users.types';
import type {
  AdminAuditLogsFilter,
  AdminBookingsFilter,
  AdminEventsFilter,
  AdminUsersFilter,
} from './admin.types';

const safeUserSelect = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

function buildMeta(page: number, limit: number, totalItems: number): PaginationMeta {
  return {
    page,
    limit,
    totalItems,
    totalPages: Math.max(1, Math.ceil(totalItems / limit)),
  };
}

export class AdminRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async listUsers(
    filters: AdminUsersFilter,
  ): Promise<{ users: UserProfile[]; meta: PaginationMeta }> {
    const where: Prisma.UserWhereInput = {
      ...(filters.role ? { role: filters.role as unknown as PrismaUserRole } : {}),
      ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
      ...(filters.search
        ? {
            OR: [
              { email: { contains: filters.search, mode: 'insensitive' } },
              { fullName: { contains: filters.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (filters.page - 1) * filters.limit;
    const [items, totalItems] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: safeUserSelect,
        orderBy: { createdAt: 'desc' },
        skip,
        take: filters.limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      users: items.map(toUserProfile),
      meta: buildMeta(filters.page, filters.limit, totalItems),
    };
  }

  public async updateUserAndAudit(params: {
    targetUserId: string;
    actorId: string;
    role?: UserRole;
    isActive?: boolean;
    reason?: string;
    ipAddress?: string;
  }): Promise<UserProfile> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id: params.targetUserId },
        select: safeUserSelect,
      });

      if (!existing) {
        throw new NotFoundError('User not found');
      }

      const nextRole =
        params.role !== undefined ? (params.role as unknown as PrismaUserRole) : existing.role;
      const nextIsActive = params.isActive !== undefined ? params.isActive : existing.isActive;

      const updated = await tx.user.update({
        where: { id: params.targetUserId },
        data: {
          role: nextRole,
          isActive: nextIsActive,
        },
        select: safeUserSelect,
      });

      if (params.isActive === false) {
        await tx.refreshToken.updateMany({
          where: {
            userId: params.targetUserId,
            revokedAt: null,
          },
          data: {
            revokedAt: new Date(),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: params.actorId,
          action: 'ADMIN_USER_UPDATED',
          targetType: 'USER',
          targetId: params.targetUserId,
          ipAddress: params.ipAddress,
          metadata: {
            previousRole: existing.role,
            nextRole: updated.role,
            previousIsActive: existing.isActive,
            nextIsActive: updated.isActive,
            reason: params.reason ?? null,
          } satisfies Prisma.InputJsonObject,
        },
      });

      return toUserProfile(updated);
    });
  }

  public async listEvents(
    filters: AdminEventsFilter,
  ): Promise<{ events: AdminEventSummaryDto[]; meta: PaginationMeta }> {
    const where: Prisma.EventWhereInput = {
      ...(filters.status ? { status: filters.status as unknown as PrismaEventStatus } : {}),
      ...(filters.organizerId ? { organizerId: filters.organizerId } : {}),
      ...(filters.search
        ? {
            OR: [
              { title: { contains: filters.search, mode: 'insensitive' } },
              { category: { contains: filters.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (filters.page - 1) * filters.limit;
    const [items, totalItems] = await this.prisma.$transaction([
      this.prisma.event.findMany({
        where,
        include: {
          organizer: { select: { email: true, fullName: true } },
          venue: { select: { name: true, city: true } },
          _count: { select: { bookings: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: filters.limit,
      }),
      this.prisma.event.count({ where }),
    ]);

    const eventIds = items.map((evt) => evt.id);
    const confirmedMap = new Map<string, number>();
    if (eventIds.length > 0) {
      const confirmedCounts = await this.prisma.booking.groupBy({
        by: ['eventId'],
        where: {
          eventId: { in: eventIds },
          status: PrismaBookingStatus.CONFIRMED,
        },
        _count: { _all: true },
      });
      for (const row of confirmedCounts) {
        confirmedMap.set(row.eventId, row._count._all);
      }
    }

    const events: AdminEventSummaryDto[] = items.map((evt) => ({
      id: evt.id,
      organizerId: evt.organizerId,
      organizerEmail: evt.organizer.email,
      organizerName: evt.organizer.fullName,
      venueId: evt.venueId,
      venueName: evt.venue.name,
      venueCity: evt.venue.city,
      title: evt.title,
      slug: evt.slug,
      category: evt.category,
      status: evt.status as unknown as EventStatus,
      startsAt: evt.startsAt.toISOString(),
      endsAt: evt.endsAt.toISOString(),
      createdAt: evt.createdAt.toISOString(),
      totalBookings: evt._count.bookings,
      confirmedBookings: confirmedMap.get(evt.id) ?? 0,
    }));

    return {
      events,
      meta: buildMeta(filters.page, filters.limit, totalItems),
    };
  }

  public async cancelEventAndAudit(params: {
    eventId: string;
    actorId: string;
    reason?: string;
    ipAddress?: string;
  }): Promise<AdminEventSummaryDto> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.event.findUnique({
        where: { id: params.eventId },
        include: {
          organizer: { select: { email: true, fullName: true } },
          venue: { select: { name: true, city: true } },
          _count: { select: { bookings: true } },
        },
      });

      if (!existing) {
        throw new NotFoundError('Event not found');
      }

      if (existing.status === PrismaEventStatus.CANCELLED) {
        throw new BadRequestError('Event is already cancelled');
      }

      const updated = await tx.event.update({
        where: { id: params.eventId },
        data: { status: PrismaEventStatus.CANCELLED },
        include: {
          organizer: { select: { email: true, fullName: true } },
          venue: { select: { name: true, city: true } },
          _count: { select: { bookings: true } },
        },
      });

      const confirmedBookings = await tx.booking.count({
        where: {
          eventId: params.eventId,
          status: PrismaBookingStatus.CONFIRMED,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: params.actorId,
          action: 'ADMIN_EVENT_CANCELLED',
          targetType: 'EVENT',
          targetId: params.eventId,
          ipAddress: params.ipAddress,
          metadata: {
            previousStatus: existing.status,
            nextStatus: updated.status,
            reason: params.reason ?? null,
          } satisfies Prisma.InputJsonObject,
        },
      });

      return {
        id: updated.id,
        organizerId: updated.organizerId,
        organizerEmail: updated.organizer.email,
        organizerName: updated.organizer.fullName,
        venueId: updated.venueId,
        venueName: updated.venue.name,
        venueCity: updated.venue.city,
        title: updated.title,
        slug: updated.slug,
        category: updated.category,
        status: updated.status as unknown as EventStatus,
        startsAt: updated.startsAt.toISOString(),
        endsAt: updated.endsAt.toISOString(),
        createdAt: updated.createdAt.toISOString(),
        totalBookings: updated._count.bookings,
        confirmedBookings,
      };
    });
  }

  public async listBookings(
    filters: AdminBookingsFilter,
  ): Promise<{ bookings: AdminBookingSummaryDto[]; meta: PaginationMeta }> {
    const createdAtFilter: Prisma.DateTimeFilter = {
      ...(filters.from ? { gte: filters.from } : {}),
      ...(filters.to ? { lte: filters.to } : {}),
    };

    const where: Prisma.BookingWhereInput = {
      ...(filters.status ? { status: filters.status as unknown as PrismaBookingStatus } : {}),
      ...(filters.eventId ? { eventId: filters.eventId } : {}),
      ...(filters.userId ? { userId: filters.userId } : {}),
      ...(filters.from || filters.to ? { createdAt: createdAtFilter } : {}),
    };

    const skip = (filters.page - 1) * filters.limit;
    const [items, totalItems] = await this.prisma.$transaction([
      this.prisma.booking.findMany({
        where,
        include: {
          user: { select: { email: true, fullName: true } },
          event: { select: { title: true, slug: true } },
          _count: { select: { items: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: filters.limit,
      }),
      this.prisma.booking.count({ where }),
    ]);

    const bookings: AdminBookingSummaryDto[] = items.map((b) => ({
      id: b.id,
      userId: b.userId,
      userEmail: b.user.email,
      userFullName: b.user.fullName,
      eventId: b.eventId,
      eventTitle: b.event.title,
      eventSlug: b.event.slug,
      status: b.status as unknown as BookingStatus,
      totalMinor: b.totalMinor,
      currency: b.currency,
      itemCount: b._count.items,
      expiresAt: b.expiresAt.toISOString(),
      confirmedAt: b.confirmedAt ? b.confirmedAt.toISOString() : null,
      cancelledAt: b.cancelledAt ? b.cancelledAt.toISOString() : null,
      createdAt: b.createdAt.toISOString(),
    }));

    return {
      bookings,
      meta: buildMeta(filters.page, filters.limit, totalItems),
    };
  }

  public async listAuditLogs(
    filters: AdminAuditLogsFilter,
  ): Promise<{ logs: AdminAuditLogDto[]; meta: PaginationMeta }> {
    const where: Prisma.AuditLogWhereInput = {
      ...(filters.action ? { action: filters.action } : {}),
      ...(filters.targetType ? { targetType: filters.targetType } : {}),
      ...(filters.actorId ? { actorId: filters.actorId } : {}),
    };

    const skip = (filters.page - 1) * filters.limit;
    const [items, totalItems] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        include: {
          actor: { select: { email: true, fullName: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: filters.limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    const logs: AdminAuditLogDto[] = items.map((log) => ({
      id: log.id,
      actorId: log.actorId,
      actorEmail: log.actor?.email ?? null,
      actorFullName: log.actor?.fullName ?? null,
      action: log.action,
      targetType: log.targetType,
      targetId: log.targetId,
      metadata:
        log.metadata && typeof log.metadata === 'object' && !Array.isArray(log.metadata)
          ? (log.metadata as Record<string, unknown>)
          : {},
      ipAddress: log.ipAddress,
      createdAt: log.createdAt.toISOString(),
    }));

    return {
      logs,
      meta: buildMeta(filters.page, filters.limit, totalItems),
    };
  }
}
