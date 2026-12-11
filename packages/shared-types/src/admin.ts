import type { BookingStatus, EventStatus, UserRole } from './enums';

export interface AdminListUsersQueryDto {
  role?: UserRole;
  isActive?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}

export interface AdminUpdateUserRequestDto {
  role?: UserRole;
  isActive?: boolean;
  reason?: string;
}

export interface AdminListEventsQueryDto {
  status?: EventStatus;
  search?: string;
  organizerId?: string;
  page?: number;
  limit?: number;
}

export interface AdminEventSummaryDto {
  id: string;
  organizerId: string;
  organizerEmail: string;
  organizerName: string;
  venueId: string;
  venueName: string;
  venueCity: string;
  title: string;
  slug: string;
  category: string;
  status: EventStatus;
  startsAt: string;
  endsAt: string;
  createdAt: string;
  totalBookings: number;
  confirmedBookings: number;
}

export interface AdminModerateEventRequestDto {
  status: EventStatus;
  reason?: string;
}

export interface AdminListBookingsQueryDto {
  status?: BookingStatus;
  eventId?: string;
  userId?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface AdminBookingSummaryDto {
  id: string;
  userId: string;
  userEmail: string;
  userFullName: string;
  eventId: string;
  eventTitle: string;
  eventSlug: string;
  status: BookingStatus;
  totalMinor: number;
  currency: string;
  itemCount: number;
  expiresAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export interface AdminListAuditLogsQueryDto {
  action?: string;
  targetType?: string;
  actorId?: string;
  page?: number;
  limit?: number;
}

export interface AdminAuditLogDto {
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  actorFullName: string | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}
