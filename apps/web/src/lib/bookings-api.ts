import type {
  BookingDto,
  BookingStatus,
  CreateBookingRequestDto,
  ListBookingsQueryDto,
  PaginationMeta,
} from '@eventx/shared-types';
import { apiFetch } from './api-client';

export const MAX_SEATS_PER_BOOKING = 10;

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `book-${crypto.randomUUID()}`;
  }
  return `book-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function getRemainingHoldSeconds(expiresAtIso: string, nowMs = Date.now()): number {
  const expiresMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiresMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((expiresMs - nowMs) / 1000));
}

export function formatCountdownSeconds(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function buildBookingsQueryString(query?: ListBookingsQueryDto): string {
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

export async function createBooking(
  input: CreateBookingRequestDto,
  idempotencyKey: string,
): Promise<BookingDto> {
  const res = await apiFetch<BookingDto>('/bookings', {
    method: 'POST',
    headers: {
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function fetchMyBookings(
  query?: ListBookingsQueryDto,
): Promise<{ bookings: BookingDto[]; meta?: PaginationMeta }> {
  const qs = buildBookingsQueryString(query);
  const res = await apiFetch<BookingDto[]>(`/bookings${qs}`);
  return { bookings: res.data, meta: res.meta };
}

export async function fetchBookingById(bookingId: string): Promise<BookingDto> {
  const res = await apiFetch<BookingDto>(`/bookings/${encodeURIComponent(bookingId)}`);
  return res.data;
}

export async function cancelBooking(bookingId: string): Promise<BookingDto> {
  const res = await apiFetch<BookingDto>(`/bookings/${encodeURIComponent(bookingId)}/cancel`, {
    method: 'POST',
  });
  return res.data;
}

export function getBookingStatusBadgeClass(status: BookingStatus | string): string {
  switch (status) {
    case 'CONFIRMED':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'REFUND_PENDING':
      return 'bg-orange-50 text-orange-800 border-orange-200';
    case 'PENDING_PAYMENT':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'EXPIRED':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}
