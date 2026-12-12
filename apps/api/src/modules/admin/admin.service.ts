import {
  EventStatus,
  UserRole,
  type AdminAuditLogDto,
  type AdminBookingSummaryDto,
  type AdminDeleteEventResultDto,
  type AdminEventOverviewDto,
  type AdminEventSummaryDto,
  type AdminNotificationSummaryDto,
  type AdminPaymentSummaryDto,
  type AdminPaymentTotalsDto,
  type NotificationStatus,
  type PaginationMeta,
  type PaymentStatus,
  type UserProfile,
} from '@eventx/shared-types';
import { BadRequestError } from '../../shared/errors';
import type { AnalyticsCacheCoordinator } from '../analytics/analytics-cache';
import type { EventCacheCoordinator } from '../events/event-cache';
import type { PaymentService } from '../payments/payment.service';
import type { AdminRepository } from './admin.repository';
import type {
  AdminAuditLogsFilter,
  AdminBookingsFilter,
  AdminEventsFilter,
  AdminModerateEventInput,
  AdminUpdateUserInput,
  AdminUsersFilter,
} from './admin.types';

export class AdminService {
  constructor(
    private readonly adminRepo: AdminRepository,
    private readonly eventCache?: EventCacheCoordinator,
    private readonly analyticsCache?: AnalyticsCacheCoordinator,
    private readonly paymentService?: PaymentService,
  ) {}

  public async listUsers(
    filters: AdminUsersFilter,
  ): Promise<{ users: UserProfile[]; meta: PaginationMeta }> {
    return this.adminRepo.listUsers(filters);
  }

  public async updateUser(params: {
    targetUserId: string;
    actorId: string;
    input: AdminUpdateUserInput;
    ipAddress?: string;
  }): Promise<UserProfile> {
    if (params.targetUserId === params.actorId) {
      if (params.input.isActive === false) {
        throw new BadRequestError('Administrators cannot deactivate their own account');
      }
      if (params.input.role !== undefined && params.input.role !== UserRole.ADMIN) {
        throw new BadRequestError('Administrators cannot demote their own role');
      }
    }

    const { user: updated, cancelledEvents } = await this.adminRepo.updateUserAndAudit({
      targetUserId: params.targetUserId,
      actorId: params.actorId,
      role: params.input.role,
      isActive: params.input.isActive,
      reason: params.input.reason,
      ipAddress: params.ipAddress,
    });

    await Promise.all([
      cancelledEvents.length > 0
        ? this.eventCache?.invalidateVenueEvents(cancelledEvents)
        : Promise.resolve(),
      this.analyticsCache?.invalidateAll(),
    ]);
    return updated;
  }

  public async listEvents(
    filters: AdminEventsFilter,
  ): Promise<{ events: AdminEventSummaryDto[]; meta: PaginationMeta }> {
    return this.adminRepo.listEvents(filters);
  }

  public async moderateEvent(params: {
    eventId: string;
    actorId: string;
    input: AdminModerateEventInput;
    ipAddress?: string;
  }): Promise<AdminEventSummaryDto> {
    if (params.input.status !== EventStatus.CANCELLED) {
      throw new BadRequestError(
        'Admin moderation supports cancelling events only; use the organizer publish workflow for inventory initialization',
      );
    }

    const cancelled = await this.adminRepo.cancelEventAndAudit({
      eventId: params.eventId,
      actorId: params.actorId,
      reason: params.input.reason,
      ipAddress: params.ipAddress,
    });

    await Promise.all([
      this.eventCache?.invalidateEvent(cancelled.id, cancelled.slug),
      this.analyticsCache?.invalidateAll(),
    ]);

    return cancelled;
  }

  public async listBookings(
    filters: AdminBookingsFilter,
  ): Promise<{ bookings: AdminBookingSummaryDto[]; meta: PaginationMeta }> {
    return this.adminRepo.listBookings(filters);
  }

  public async listAuditLogs(
    filters: AdminAuditLogsFilter,
  ): Promise<{ logs: AdminAuditLogDto[]; meta: PaginationMeta }> {
    return this.adminRepo.listAuditLogs(filters);
  }

  public async getEventOverview(eventId: string): Promise<AdminEventOverviewDto> {
    return this.adminRepo.getEventOverview(eventId);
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
    return this.adminRepo.listPayments(filters);
  }

  public async listNotifications(filters: {
    eventId?: string;
    status?: NotificationStatus;
    eventType?: string;
    search?: string;
    page: number;
    limit: number;
  }): Promise<{ notifications: AdminNotificationSummaryDto[]; meta: PaginationMeta }> {
    return this.adminRepo.listNotifications(filters);
  }

  public async deleteEvent(params: {
    eventId: string;
    actorId: string;
    ipAddress?: string;
  }): Promise<AdminDeleteEventResultDto> {
    const prepared = await this.adminRepo.prepareEventDeletionAndAudit(params);
    await this.eventCache?.invalidateEvent(prepared.deletedId, prepared.slug);

    let refundedCount = 0;
    if (this.paymentService && prepared.refundTargets.length > 0) {
      for (const target of prepared.refundTargets) {
        const outcome = await this.paymentService.processEventCancellationRefund({
          paymentId: target.paymentId,
          bookingId: target.bookingId,
          providerPaymentId: target.providerPaymentId,
          amountMinor: target.amountMinor,
          currency: target.currency,
          actorId: params.actorId,
          reason: 'Event permanently deleted by administrator',
        });
        if (outcome === 'REFUNDED') {
          refundedCount += 1;
        }
      }
    }

    const result = await this.adminRepo.tryFinalizeEventDeletion({
      eventId: prepared.deletedId,
      actorId: params.actorId,
      ipAddress: params.ipAddress,
      totalEligibleRefunds: prepared.refundTargets.length,
      refundedCount,
    });

    await this.analyticsCache?.invalidateAll();
    return result;
  }
}
