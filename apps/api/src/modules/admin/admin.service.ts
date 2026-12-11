import {
  EventStatus,
  UserRole,
  type AdminAuditLogDto,
  type AdminBookingSummaryDto,
  type AdminEventSummaryDto,
  type PaginationMeta,
  type UserProfile,
} from '@eventx/shared-types';
import { BadRequestError } from '../../shared/errors';
import type { AnalyticsCacheCoordinator } from '../analytics/analytics-cache';
import type { EventCacheCoordinator } from '../events/event-cache';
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

    const updated = await this.adminRepo.updateUserAndAudit({
      targetUserId: params.targetUserId,
      actorId: params.actorId,
      role: params.input.role,
      isActive: params.input.isActive,
      reason: params.input.reason,
      ipAddress: params.ipAddress,
    });

    await this.analyticsCache?.invalidateAll();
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
}
