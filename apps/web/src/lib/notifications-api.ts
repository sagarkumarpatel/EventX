import type {
  ListNotificationsQueryDto,
  NotificationDto,
  NotificationStatus,
  PaginationMeta,
} from '@eventx/shared-types';
import { apiFetch } from './api-client';

export function buildNotificationsQueryString(query?: ListNotificationsQueryDto): string {
  if (!query) {
    return '';
  }

  const params = new URLSearchParams();
  if (query.status) {
    params.set('status', query.status);
  }
  if (query.page !== undefined) {
    params.set('page', String(query.page));
  }
  if (query.limit !== undefined) {
    params.set('limit', String(query.limit));
  }

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function getNotificationStatusBadgeClass(status: NotificationStatus | string): string {
  switch (status) {
    case 'SENT':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'PENDING':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'FAILED':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function formatNotificationEventType(eventType: string): string {
  switch (eventType) {
    case 'booking.confirmed':
      return 'Booking Confirmed';
    case 'booking.expired':
      return 'Reservation Expired';
    case 'payment.succeeded':
      return 'Payment Succeeded';
    case 'payment.failed':
      return 'Payment Failed';
    case 'payment.refunded':
      return 'Payment Refunded';
    default:
      return eventType
        .split('.')
        .map((part) => (part.length > 0 ? part[0]!.toUpperCase() + part.slice(1) : part))
        .join(' ');
  }
}

export async function fetchMyNotifications(
  query?: ListNotificationsQueryDto,
): Promise<{ notifications: NotificationDto[]; meta?: PaginationMeta }> {
  const qs = buildNotificationsQueryString(query);
  const res = await apiFetch<NotificationDto[]>(`/notifications${qs}`);
  return { notifications: res.data, meta: res.meta };
}
