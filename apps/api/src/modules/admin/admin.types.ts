import type { BookingStatus, EventStatus, UserRole } from '@eventx/shared-types';

export interface AdminUsersFilter {
  role?: UserRole;
  isActive?: boolean;
  search?: string;
  page: number;
  limit: number;
}

export interface AdminUpdateUserInput {
  role?: UserRole;
  isActive?: boolean;
  reason?: string;
}

export interface AdminEventsFilter {
  status?: EventStatus | 'EXPIRED';
  search?: string;
  organizerId?: string;
  page: number;
  limit: number;
}

export interface AdminModerateEventInput {
  status: EventStatus;
  reason?: string;
}

export interface AdminBookingsFilter {
  status?: BookingStatus;
  eventStatus?: EventStatus;
  eventId?: string;
  userId?: string;
  from?: Date;
  to?: Date;
  page: number;
  limit: number;
}

export interface AdminAuditLogsFilter {
  action?: string;
  targetType?: string;
  actorId?: string;
  page: number;
  limit: number;
}
