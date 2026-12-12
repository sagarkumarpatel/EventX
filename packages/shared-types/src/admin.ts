import type {
  BookingStatus,
  EventStatus,
  NotificationChannel,
  NotificationStatus,
  PaymentStatus,
  UserRole,
} from './enums';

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
  status?: EventStatus | 'EXPIRED';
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
  isExpired?: boolean;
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
  eventStatus?: EventStatus;
  eventId?: string;
  userId?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface AdminBookingLatestPaymentDto {
  id: string;
  status: PaymentStatus;
  amountMinor: number;
  refundedMinor: number;
  providerOrderId: string;
}

export interface AdminBookingSummaryDto {
  id: string;
  userId: string;
  userEmail: string;
  userFullName: string;
  eventId: string;
  eventTitle: string;
  eventSlug: string;
  eventStatus: EventStatus;
  status: BookingStatus;
  totalMinor: number;
  currency: string;
  itemCount: number;
  latestPayment: AdminBookingLatestPaymentDto | null;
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

export interface AdminListPaymentsQueryDto {
  eventId?: string;
  status?: PaymentStatus;
  refundOnly?: boolean;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface AdminPaymentSummaryDto {
  id: string;
  bookingId: string;
  eventId: string;
  eventTitle: string;
  eventStatus: EventStatus;
  userId: string;
  userEmail: string;
  userFullName: string;
  provider: string;
  providerOrderId: string;
  providerPaymentId: string | null;
  providerRefundId: string | null;
  status: PaymentStatus;
  amountMinor: number;
  refundedMinor: number;
  currency: string;
  refundReason: string | null;
  failureReason: string | null;
  succeededAt: string | null;
  failedAt: string | null;
  refundedAt: string | null;
  createdAt: string;
}

export interface AdminPaymentTotalsDto {
  totalTransactions: number;
  successfulCount: number;
  grossCollectedMinor: number;
  totalRefundedMinor: number;
  netCollectedMinor: number;
  refundPendingCount: number;
  failedCount: number;
  refundedCount: number;
}

export interface AdminListNotificationsQueryDto {
  eventId?: string;
  status?: NotificationStatus;
  eventType?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface AdminNotificationSummaryDto {
  id: string;
  outboxEventId: string;
  userId: string;
  eventId: string | null;
  eventTitle: string | null;
  userFullName: string | null;
  recipientEmail: string;
  eventType: string;
  channel: NotificationChannel;
  subject: string;
  body: string;
  status: NotificationStatus;
  attemptCount: number;
  errorMessage: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface AdminEventOverviewDto {
  event: AdminEventSummaryDto;
  paymentTotals: AdminPaymentTotalsDto;
  notificationCount: number;
  pendingCancellationRequests: number;
}

export interface AdminDeleteEventResultDto {
  deletedId: string;
  title: string;
  deleted: boolean;
  deletionStatus: 'DELETED' | 'DELETION_PENDING_REFUNDS';
  totalEligibleRefunds: number;
  refundedCount: number;
  refundPendingCount: number;
  refundFailedCount: number;
}
