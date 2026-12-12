import type {
  AdminAuditLogDto,
  AdminBookingSummaryDto,
  AdminDeleteEventResultDto,
  AdminEventOverviewDto,
  AdminEventSummaryDto,
  AdminListAuditLogsQueryDto,
  AdminListBookingsQueryDto,
  AdminListEventsQueryDto,
  AdminListNotificationsQueryDto,
  AdminListPaymentsQueryDto,
  AdminListUsersQueryDto,
  AdminModerateEventRequestDto,
  AdminNotificationSummaryDto,
  AdminPaymentSummaryDto,
  AdminPaymentTotalsDto,
  AdminUpdateUserRequestDto,
  EventCancellationRequestDto,
  EventCancellationRequestStatus,
  EventCancellationSummaryDto,
  PaginationMeta,
  ReviewEventCancellationRequestDto,
  UserProfile,
} from '@eventx/shared-types';
import { apiFetch } from './api-client';

export function buildAdminUsersQueryString(query: AdminListUsersQueryDto = {}): string {
  const params = new URLSearchParams();
  if (query.role) params.set('role', query.role);
  if (query.isActive !== undefined) params.set('isActive', String(query.isActive));
  if (query.search?.trim()) params.set('search', query.search.trim());
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function buildAdminEventsQueryString(query: AdminListEventsQueryDto = {}): string {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.search?.trim()) params.set('search', query.search.trim());
  if (query.organizerId?.trim()) params.set('organizerId', query.organizerId.trim());
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function buildAdminBookingsQueryString(query: AdminListBookingsQueryDto = {}): string {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.eventStatus) params.set('eventStatus', query.eventStatus);
  if (query.eventId?.trim()) params.set('eventId', query.eventId.trim());
  if (query.userId?.trim()) params.set('userId', query.userId.trim());
  if (query.from?.trim()) params.set('from', query.from.trim());
  if (query.to?.trim()) params.set('to', query.to.trim());
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function buildAdminAuditLogsQueryString(query: AdminListAuditLogsQueryDto = {}): string {
  const params = new URLSearchParams();
  if (query.action?.trim()) params.set('action', query.action.trim());
  if (query.targetType?.trim()) params.set('targetType', query.targetType.trim());
  if (query.actorId?.trim()) params.set('actorId', query.actorId.trim());
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchAdminUsers(
  query: AdminListUsersQueryDto = {},
): Promise<{ users: UserProfile[]; meta?: PaginationMeta }> {
  const qs = buildAdminUsersQueryString(query);
  const res = await apiFetch<UserProfile[]>(`/admin/users${qs}`);
  return { users: res.data, meta: res.meta };
}

export async function updateAdminUser(
  userId: string,
  input: AdminUpdateUserRequestDto,
): Promise<UserProfile> {
  const res = await apiFetch<UserProfile>(`/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function fetchAdminEvents(
  query: AdminListEventsQueryDto = {},
): Promise<{ events: AdminEventSummaryDto[]; meta?: PaginationMeta }> {
  const qs = buildAdminEventsQueryString(query);
  const res = await apiFetch<AdminEventSummaryDto[]>(`/admin/events${qs}`);
  return { events: res.data, meta: res.meta };
}

export async function moderateAdminEvent(
  eventId: string,
  input: AdminModerateEventRequestDto,
): Promise<AdminEventSummaryDto> {
  const res = await apiFetch<AdminEventSummaryDto>(
    `/admin/events/${encodeURIComponent(eventId)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
  return res.data;
}

export async function deleteAdminEvent(eventId: string): Promise<AdminDeleteEventResultDto> {
  const res = await apiFetch<AdminDeleteEventResultDto>(
    `/admin/events/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
    },
  );
  return res.data;
}

export async function fetchAdminBookings(
  query: AdminListBookingsQueryDto = {},
): Promise<{ bookings: AdminBookingSummaryDto[]; meta?: PaginationMeta }> {
  const qs = buildAdminBookingsQueryString(query);
  const res = await apiFetch<AdminBookingSummaryDto[]>(`/admin/bookings${qs}`);
  return { bookings: res.data, meta: res.meta };
}

export async function fetchAdminAuditLogs(
  query: AdminListAuditLogsQueryDto = {},
): Promise<{ logs: AdminAuditLogDto[]; meta?: PaginationMeta }> {
  const qs = buildAdminAuditLogsQueryString(query);
  const res = await apiFetch<AdminAuditLogDto[]>(`/admin/audit-logs${qs}`);
  return { logs: res.data, meta: res.meta };
}

export async function fetchAdminCancellationRequests(params?: {
  status?: EventCancellationRequestStatus;
  page?: number;
  limit?: number;
}): Promise<{ requests: EventCancellationRequestDto[]; meta?: PaginationMeta }> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set('status', params.status);
  if (params?.page !== undefined) qs.set('page', String(params.page));
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));
  const query = qs.toString();
  const res = await apiFetch<EventCancellationRequestDto[]>(
    `/admin/event-cancellation-requests${query ? `?${query}` : ''}`,
  );
  return { requests: res.data, meta: res.meta };
}

export async function reviewAdminCancellationRequest(
  id: string,
  input: ReviewEventCancellationRequestDto,
): Promise<EventCancellationRequestDto & { cancellationSummary?: EventCancellationSummaryDto }> {
  const res = await apiFetch<
    EventCancellationRequestDto & { cancellationSummary?: EventCancellationSummaryDto }
  >(`/admin/event-cancellation-requests/${encodeURIComponent(id)}/review`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function fetchAdminEventOverview(eventId: string): Promise<AdminEventOverviewDto> {
  const res = await apiFetch<AdminEventOverviewDto>(
    `/admin/events/${encodeURIComponent(eventId)}/overview`,
  );
  return res.data;
}

export async function fetchAdminPayments(query: AdminListPaymentsQueryDto = {}): Promise<{
  payments: AdminPaymentSummaryDto[];
  totals: AdminPaymentTotalsDto;
  meta?: PaginationMeta;
}> {
  const qs = new URLSearchParams();
  if (query.eventId) qs.set('eventId', query.eventId);
  if (query.status) qs.set('status', query.status);
  if (query.refundOnly !== undefined) qs.set('refundOnly', String(query.refundOnly));
  if (query.search?.trim()) qs.set('search', query.search.trim());
  if (query.from) qs.set('from', query.from);
  if (query.to) qs.set('to', query.to);
  if (query.page !== undefined) qs.set('page', String(query.page));
  if (query.limit !== undefined) qs.set('limit', String(query.limit));
  const qsStr = qs.toString();
  const res = await apiFetch<{
    payments: AdminPaymentSummaryDto[];
    totals: AdminPaymentTotalsDto;
  }>(`/admin/payments${qsStr ? `?${qsStr}` : ''}`);
  return { payments: res.data.payments, totals: res.data.totals, meta: res.meta };
}

export async function fetchAdminNotifications(
  query: AdminListNotificationsQueryDto = {},
): Promise<{ notifications: AdminNotificationSummaryDto[]; meta?: PaginationMeta }> {
  const qs = new URLSearchParams();
  if (query.eventId) qs.set('eventId', query.eventId);
  if (query.status) qs.set('status', query.status);
  if (query.eventType?.trim()) qs.set('eventType', query.eventType.trim());
  if (query.search?.trim()) qs.set('search', query.search.trim());
  if (query.page !== undefined) qs.set('page', String(query.page));
  if (query.limit !== undefined) qs.set('limit', String(query.limit));
  const qsStr = qs.toString();
  const res = await apiFetch<AdminNotificationSummaryDto[]>(
    `/admin/notifications${qsStr ? `?${qsStr}` : ''}`,
  );
  return { notifications: res.data, meta: res.meta };
}
