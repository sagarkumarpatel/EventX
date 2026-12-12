import type {
  AdminAuditLogDto,
  AdminBookingSummaryDto,
  AdminDeleteEventResultDto,
  AdminEventOverviewDto,
  AdminEventSummaryDto,
  AdminNotificationSummaryDto,
  AdminPaymentSummaryDto,
  AdminPaymentTotalsDto,
  BookingStatus,
  EventStatus,
  NotificationChannel,
  NotificationStatus,
  PaginationMeta,
  PaymentStatus,
  UserProfile,
  UserRole,
} from '@eventx/shared-types';
import {
  BookingStatus as PrismaBookingStatus,
  EventCancellationRequestStatus as PrismaCancellationRequestStatus,
  EventStatus as PrismaEventStatus,
  NotificationStatus as PrismaNotificationStatus,
  PaymentStatus as PrismaPaymentStatus,
  SeatStatus as PrismaSeatStatus,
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
  }): Promise<{ user: UserProfile; cancelledEvents: Array<{ id: string; slug: string }> }> {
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

      let cancelledEvents: Array<{ id: string; slug: string }> = [];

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

        const activeEvents = await tx.event.findMany({
          where: {
            organizerId: params.targetUserId,
            status: { in: [PrismaEventStatus.DRAFT, PrismaEventStatus.PUBLISHED] },
          },
          select: { id: true, slug: true },
        });

        if (activeEvents.length > 0) {
          await tx.event.updateMany({
            where: { id: { in: activeEvents.map((e) => e.id) } },
            data: { status: PrismaEventStatus.CANCELLED },
          });
          cancelledEvents = activeEvents;
        }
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
            cancelledEventCount: cancelledEvents.length,
            cancelledEventIds: cancelledEvents.map((e) => e.id),
            reason: params.reason ?? null,
          } satisfies Prisma.InputJsonObject,
        },
      });

      return {
        user: toUserProfile(updated),
        cancelledEvents,
      };
    });
  }

  public async listEvents(
    filters: AdminEventsFilter,
  ): Promise<{ events: AdminEventSummaryDto[]; meta: PaginationMeta }> {
    const now = new Date();
    const where: Prisma.EventWhereInput = {
      archivedAt: null,
      ...(filters.status === 'EXPIRED'
        ? {
            status: { not: PrismaEventStatus.CANCELLED },
            endsAt: { lte: now },
          }
        : filters.status
          ? { status: filters.status as unknown as PrismaEventStatus }
          : {}),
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
      isExpired: evt.status !== PrismaEventStatus.CANCELLED && evt.endsAt <= new Date(),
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
        isExpired: updated.endsAt <= new Date() && updated.status !== PrismaEventStatus.CANCELLED,
        startsAt: updated.startsAt.toISOString(),
        endsAt: updated.endsAt.toISOString(),
        createdAt: updated.createdAt.toISOString(),
        totalBookings: updated._count.bookings,
        confirmedBookings,
      };
    });
  }

  public async prepareEventDeletionAndAudit(params: {
    eventId: string;
    actorId: string;
    ipAddress?: string;
  }): Promise<{
    deletedId: string;
    slug: string;
    title: string;
    refundTargets: Array<{
      paymentId: string;
      bookingId: string;
      providerPaymentId: string;
      amountMinor: number;
      currency: string;
    }>;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          slug: string;
          title: string;
          status: PrismaEventStatus;
          ends_at: Date;
          archived_at: Date | null;
        }>
      >`
        SELECT id, slug, title, status, ends_at, archived_at
        FROM events
        WHERE id = ${params.eventId}::uuid
        FOR UPDATE
      `;

      const locked = rows[0];
      if (!locked || locked.archived_at !== null) {
        throw new NotFoundError('Event not found');
      }

      const now = new Date();
      if (locked.status !== PrismaEventStatus.CANCELLED) {
        await tx.event.update({
          where: { id: params.eventId },
          data: { status: PrismaEventStatus.CANCELLED },
        });
      }

      // Immediately release any unpaid reservation holds
      const pendingHoldBookings = await tx.booking.findMany({
        where: {
          eventId: params.eventId,
          status: PrismaBookingStatus.PENDING_PAYMENT,
        },
        select: { id: true },
      });

      if (pendingHoldBookings.length > 0) {
        const pendingIds = pendingHoldBookings.map((b) => b.id);
        await tx.booking.updateMany({
          where: { id: { in: pendingIds } },
          data: {
            status: PrismaBookingStatus.CANCELLED,
            cancelledAt: now,
          },
        });
        await tx.eventSeat.updateMany({
          where: {
            eventId: params.eventId,
            heldByBookingId: { in: pendingIds },
            status: PrismaSeatStatus.HELD,
          },
          data: {
            status: PrismaSeatStatus.AVAILABLE,
            heldByBookingId: null,
            holdExpiresAt: null,
            version: { increment: 1 },
          },
        });
      }

      // Close any pending cancellation requests since Admin is deleting the event
      await tx.eventCancellationRequest.updateMany({
        where: {
          eventId: params.eventId,
          status: PrismaCancellationRequestStatus.PENDING,
        },
        data: {
          status: PrismaCancellationRequestStatus.APPROVED,
          reviewedById: params.actorId,
          reviewedAt: now,
          adminNote: 'Event deletion initiated by administrator',
        },
      });

      // Mark any unsettled PENDING/PROCESSING payment attempts on CANCELLED/EXPIRED bookings as FAILED
      await tx.payment.updateMany({
        where: {
          booking: {
            eventId: params.eventId,
            status: { in: [PrismaBookingStatus.CANCELLED, PrismaBookingStatus.EXPIRED] },
          },
          status: { in: [PrismaPaymentStatus.PENDING, PrismaPaymentStatus.PROCESSING] },
        },
        data: {
          status: PrismaPaymentStatus.FAILED,
          failureReason: 'Event deleted before payment completed',
          failedAt: now,
        },
      });

      // Transition newly affected CONFIRMED paid bookings to REFUND_PENDING and notify customers
      const confirmedBookings = await tx.booking.findMany({
        where: {
          eventId: params.eventId,
          status: PrismaBookingStatus.CONFIRMED,
        },
        include: {
          payments: {
            where: { status: PrismaPaymentStatus.SUCCEEDED },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      });

      if (confirmedBookings.length > 0) {
        await tx.booking.updateMany({
          where: { id: { in: confirmedBookings.map((b) => b.id) } },
          data: {
            status: PrismaBookingStatus.REFUND_PENDING,
            cancelledAt: now,
          },
        });

        for (const booking of confirmedBookings) {
          const succeededPayment = booking.payments[0];
          if (succeededPayment) {
            await tx.payment.update({
              where: { id: succeededPayment.id },
              data: { status: PrismaPaymentStatus.REFUND_PENDING },
            });
          }

          await tx.outboxEvent.create({
            data: {
              aggregateType: 'BOOKING',
              aggregateId: booking.id,
              eventType: 'event.cancelled',
              routingKey: 'event.cancelled',
              payload: {
                bookingId: booking.id,
                userId: booking.userId,
                eventId: params.eventId,
                amountMinor: booking.totalMinor,
                currency: booking.currency,
                refundStatus: 'REFUND_PENDING',
              },
            },
          });
        }
      }

      // Collect all REFUND_PENDING and REFUND_FAILED payments on this event (new + retries)
      const paymentsToRefund = await tx.payment.findMany({
        where: {
          booking: { eventId: params.eventId },
          status: { in: [PrismaPaymentStatus.REFUND_PENDING, PrismaPaymentStatus.REFUND_FAILED] },
        },
        select: {
          id: true,
          bookingId: true,
          providerPaymentId: true,
          amountMinor: true,
          currency: true,
        },
      });

      const refundTargets = paymentsToRefund.map((p) => ({
        paymentId: p.id,
        bookingId: p.bookingId,
        providerPaymentId: p.providerPaymentId ?? p.id,
        amountMinor: p.amountMinor,
        currency: p.currency,
      }));

      await tx.auditLog.create({
        data: {
          actorId: params.actorId,
          action: 'ADMIN_EVENT_DELETION_INITIATED',
          targetType: 'EVENT',
          targetId: params.eventId,
          ipAddress: params.ipAddress ?? null,
          metadata: {
            eventId: params.eventId,
            title: locked.title,
            previousStatus: locked.status,
            refundTargetsCount: refundTargets.length,
          } satisfies Prisma.InputJsonObject,
        },
      });

      return {
        deletedId: locked.id,
        slug: locked.slug,
        title: locked.title,
        refundTargets,
      };
    });
  }

  public async tryFinalizeEventDeletion(params: {
    eventId: string;
    actorId: string;
    ipAddress?: string;
    totalEligibleRefunds: number;
    refundedCount: number;
  }): Promise<AdminDeleteEventResultDto> {
    return this.prisma.$transaction(async (tx) => {
      const evt = await tx.event.findUnique({
        where: { id: params.eventId },
        select: { id: true, title: true, status: true, endsAt: true, archivedAt: true },
      });
      if (!evt) {
        throw new NotFoundError('Event not found');
      }

      const [
        refundPendingCount,
        refundFailedCount,
        pendingPaymentsCount,
        unrefundedConfirmedCount,
      ] = await Promise.all([
        tx.payment.count({
          where: {
            booking: { eventId: params.eventId },
            status: PrismaPaymentStatus.REFUND_PENDING,
          },
        }),
        tx.payment.count({
          where: {
            booking: { eventId: params.eventId },
            status: PrismaPaymentStatus.REFUND_FAILED,
          },
        }),
        tx.payment.count({
          where: {
            booking: { eventId: params.eventId },
            status: { in: [PrismaPaymentStatus.PENDING, PrismaPaymentStatus.PROCESSING] },
          },
        }),
        tx.booking.count({
          where: {
            eventId: params.eventId,
            status: PrismaBookingStatus.CONFIRMED,
            payments: { some: { status: PrismaPaymentStatus.SUCCEEDED } },
          },
        }),
      ]);

      const canFinalize =
        refundPendingCount === 0 &&
        refundFailedCount === 0 &&
        pendingPaymentsCount === 0 &&
        unrefundedConfirmedCount === 0;

      if (canFinalize) {
        const now = new Date();
        if (!evt.archivedAt) {
          await tx.event.update({
            where: { id: params.eventId },
            data: { archivedAt: now },
          });

          await tx.auditLog.create({
            data: {
              actorId: params.actorId,
              action: 'ADMIN_EVENT_DELETED',
              targetType: 'EVENT',
              targetId: params.eventId,
              ipAddress: params.ipAddress ?? null,
              metadata: {
                eventId: params.eventId,
                title: evt.title,
                status: evt.status,
                archivedAt: now.toISOString(),
                refundedCount: params.refundedCount,
              } satisfies Prisma.InputJsonObject,
            },
          });
        }

        return {
          deletedId: evt.id,
          title: evt.title,
          deleted: true,
          deletionStatus: 'DELETED',
          totalEligibleRefunds: params.totalEligibleRefunds,
          refundedCount: params.refundedCount,
          refundPendingCount: 0,
          refundFailedCount: 0,
        };
      }

      return {
        deletedId: evt.id,
        title: evt.title,
        deleted: false,
        deletionStatus: 'DELETION_PENDING_REFUNDS',
        totalEligibleRefunds: params.totalEligibleRefunds,
        refundedCount: params.refundedCount,
        refundPendingCount: refundPendingCount + pendingPaymentsCount + unrefundedConfirmedCount,
        refundFailedCount,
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
      ...(filters.eventStatus
        ? { event: { status: filters.eventStatus as unknown as PrismaEventStatus } }
        : {}),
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
          event: { select: { title: true, slug: true, status: true } },
          payments: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              status: true,
              amountMinor: true,
              refundedMinor: true,
              providerOrderId: true,
            },
          },
          _count: { select: { items: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: filters.limit,
      }),
      this.prisma.booking.count({ where }),
    ]);

    const bookings: AdminBookingSummaryDto[] = items.map((b) => {
      const latest = b.payments[0];
      return {
        id: b.id,
        userId: b.userId,
        userEmail: b.user.email,
        userFullName: b.user.fullName,
        eventId: b.eventId,
        eventTitle: b.event.title,
        eventSlug: b.event.slug,
        eventStatus: b.event.status as unknown as EventStatus,
        status: b.status as unknown as BookingStatus,
        totalMinor: b.totalMinor,
        currency: b.currency,
        itemCount: b._count.items,
        latestPayment: latest
          ? {
              id: latest.id,
              status: latest.status as unknown as PaymentStatus,
              amountMinor: latest.amountMinor,
              refundedMinor: latest.refundedMinor,
              providerOrderId: latest.providerOrderId,
            }
          : null,
        expiresAt: b.expiresAt.toISOString(),
        confirmedAt: b.confirmedAt ? b.confirmedAt.toISOString() : null,
        cancelledAt: b.cancelledAt ? b.cancelledAt.toISOString() : null,
        createdAt: b.createdAt.toISOString(),
      };
    });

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

  private async computePaymentTotals(
    where: Prisma.PaymentWhereInput,
  ): Promise<AdminPaymentTotalsDto> {
    const grouped = await this.prisma.payment.groupBy({
      by: ['status'],
      where,
      _count: { _all: true },
      _sum: { amountMinor: true, refundedMinor: true },
    });

    let totalTransactions = 0;
    let successfulCount = 0;
    let grossCollectedMinor = 0;
    let totalRefundedMinor = 0;
    let refundPendingCount = 0;
    let failedCount = 0;
    let refundedCount = 0;

    for (const row of grouped) {
      const count = row._count._all;
      const amountSum = row._sum.amountMinor ?? 0;
      const refundedSum = row._sum.refundedMinor ?? 0;
      totalTransactions += count;

      if (row.status === PrismaPaymentStatus.SUCCEEDED) {
        successfulCount += count;
        grossCollectedMinor += amountSum;
      } else if (row.status === PrismaPaymentStatus.REFUNDED) {
        refundedCount += count;
        grossCollectedMinor += amountSum;
        totalRefundedMinor += refundedSum > 0 ? refundedSum : amountSum;
      } else if (row.status === PrismaPaymentStatus.REFUND_PENDING) {
        refundPendingCount += count;
        grossCollectedMinor += amountSum;
      } else if (row.status === PrismaPaymentStatus.REFUND_FAILED) {
        failedCount += count;
        grossCollectedMinor += amountSum;
      } else if (row.status === PrismaPaymentStatus.FAILED) {
        failedCount += count;
      }
    }

    return {
      totalTransactions,
      successfulCount,
      grossCollectedMinor,
      totalRefundedMinor,
      netCollectedMinor: Math.max(0, grossCollectedMinor - totalRefundedMinor),
      refundPendingCount,
      failedCount,
      refundedCount,
    };
  }

  public async getEventOverview(eventId: string): Promise<AdminEventOverviewDto> {
    const evt = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: {
        organizer: { select: { email: true, fullName: true } },
        venue: { select: { name: true, city: true } },
        _count: { select: { bookings: true } },
      },
    });

    if (!evt) {
      throw new NotFoundError('Event not found');
    }

    const [confirmedCount, paymentTotals, notificationCount, pendingCancellationRequests] =
      await Promise.all([
        this.prisma.booking.count({
          where: { eventId, status: PrismaBookingStatus.CONFIRMED },
        }),
        this.computePaymentTotals({ booking: { eventId } }),
        this.prisma.notification.count({ where: { eventId } }),
        this.prisma.eventCancellationRequest.count({
          where: { eventId, status: PrismaCancellationRequestStatus.PENDING },
        }),
      ]);

    const eventSummary: AdminEventSummaryDto = {
      id: evt.id,
      title: evt.title,
      slug: evt.slug,
      category: evt.category,
      status: evt.status as unknown as EventStatus,
      isExpired: evt.status !== PrismaEventStatus.CANCELLED && evt.endsAt <= new Date(),
      startsAt: evt.startsAt.toISOString(),
      endsAt: evt.endsAt.toISOString(),
      organizerId: evt.organizerId,
      organizerEmail: evt.organizer.email,
      organizerName: evt.organizer.fullName,
      venueId: evt.venueId,
      venueName: evt.venue.name,
      venueCity: evt.venue.city,
      totalBookings: evt._count.bookings,
      confirmedBookings: confirmedCount,
      createdAt: evt.createdAt.toISOString(),
    };

    return {
      event: eventSummary,
      paymentTotals,
      notificationCount,
      pendingCancellationRequests,
    };
  }

  public async listPayments(filters: {
    eventId?: string;
    status?: PaymentStatus;
    refundOnly?: boolean;
    search?: string;
    from?: Date;
    to?: Date;
    page: number;
    limit: number;
  }): Promise<{
    payments: AdminPaymentSummaryDto[];
    totals: AdminPaymentTotalsDto;
    meta: PaginationMeta;
  }> {
    const search = filters.search?.trim();
    const baseWhere: Prisma.PaymentWhereInput = {
      ...(filters.eventId ? { booking: { eventId: filters.eventId } } : {}),
      ...(filters.from || filters.to
        ? {
            createdAt: {
              ...(filters.from ? { gte: filters.from } : {}),
              ...(filters.to ? { lte: filters.to } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { providerOrderId: { contains: search, mode: 'insensitive' } },
              { providerPaymentId: { contains: search, mode: 'insensitive' } },
              { providerRefundId: { contains: search, mode: 'insensitive' } },
              { user: { email: { contains: search, mode: 'insensitive' } } },
              { user: { fullName: { contains: search, mode: 'insensitive' } } },
              { booking: { event: { title: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };

    const where: Prisma.PaymentWhereInput = {
      ...baseWhere,
      ...(filters.status
        ? { status: filters.status as unknown as PrismaPaymentStatus }
        : filters.refundOnly
          ? {
              status: {
                in: [
                  PrismaPaymentStatus.REFUND_PENDING,
                  PrismaPaymentStatus.REFUND_FAILED,
                  PrismaPaymentStatus.REFUNDED,
                  PrismaPaymentStatus.FAILED,
                ],
              },
            }
          : {}),
    };

    const skip = (filters.page - 1) * filters.limit;
    const [rows, totalItems, totals] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: {
          user: { select: { email: true, fullName: true } },
          booking: {
            select: {
              eventId: true,
              event: { select: { title: true, status: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: filters.limit,
      }),
      this.prisma.payment.count({ where }),
      this.computePaymentTotals(baseWhere),
    ]);

    const payments: AdminPaymentSummaryDto[] = rows.map((row) => ({
      id: row.id,
      bookingId: row.bookingId,
      eventId: row.booking.eventId,
      eventTitle: row.booking.event.title,
      eventStatus: row.booking.event.status as unknown as EventStatus,
      userId: row.userId,
      userEmail: row.user.email,
      userFullName: row.user.fullName,
      provider: row.provider,
      providerOrderId: row.providerOrderId,
      providerPaymentId: row.providerPaymentId,
      providerRefundId: row.providerRefundId,
      status: row.status as unknown as PaymentStatus,
      amountMinor: row.amountMinor,
      refundedMinor: row.refundedMinor,
      currency: row.currency,
      refundReason: row.refundReason,
      failureReason: row.failureReason,
      succeededAt: row.succeededAt ? row.succeededAt.toISOString() : null,
      failedAt: row.failedAt ? row.failedAt.toISOString() : null,
      refundedAt: row.refundedAt ? row.refundedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));

    return {
      payments,
      totals,
      meta: buildMeta(filters.page, filters.limit, totalItems),
    };
  }

  public async listNotifications(filters: {
    eventId?: string;
    status?: NotificationStatus;
    eventType?: string;
    search?: string;
    page: number;
    limit: number;
  }): Promise<{ notifications: AdminNotificationSummaryDto[]; meta: PaginationMeta }> {
    const search = filters.search?.trim();
    const where: Prisma.NotificationWhereInput = {
      ...(filters.eventId ? { eventId: filters.eventId } : {}),
      ...(filters.status ? { status: filters.status as unknown as PrismaNotificationStatus } : {}),
      ...(filters.eventType ? { eventType: filters.eventType } : {}),
      ...(search
        ? {
            OR: [
              { recipientEmail: { contains: search, mode: 'insensitive' } },
              { subject: { contains: search, mode: 'insensitive' } },
              { eventType: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (filters.page - 1) * filters.limit;
    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        include: {
          user: { select: { fullName: true } },
          event: { select: { title: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: filters.limit,
      }),
      this.prisma.notification.count({ where }),
    ]);

    const notifications: AdminNotificationSummaryDto[] = rows.map((row) => ({
      id: row.id,
      outboxEventId: row.outboxEventId,
      userId: row.userId,
      eventId: row.eventId,
      eventTitle: row.event?.title ?? null,
      userFullName: row.user.fullName,
      recipientEmail: row.recipientEmail,
      eventType: row.eventType,
      channel: row.channel as unknown as NotificationChannel,
      subject: row.subject,
      body: row.body,
      status: row.status as unknown as NotificationStatus,
      attemptCount: row.attemptCount,
      errorMessage: row.errorMessage,
      sentAt: row.sentAt ? row.sentAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));

    return {
      notifications,
      meta: buildMeta(filters.page, filters.limit, totalItems),
    };
  }
}
