'use client';

import { BookingStatus } from '@eventx/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiClientError } from '@/lib/api-client';
import {
  cancelBooking,
  fetchMyBookings,
  formatCountdownSeconds,
  getBookingStatusBadgeClass,
  getRemainingHoldSeconds,
} from '@/lib/bookings-api';
import { formatMinorCurrency } from '@/lib/inventory-api';
import { useAuth } from '@/providers/auth-provider';

export default function BookingsHistoryPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status, isAuthenticated } = useAuth();
  const [statusFilter, setStatusFilter] = useState<BookingStatus | ''>('');
  const [page, setPage] = useState<number>(1);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  const bookingsQuery = useQuery({
    queryKey: ['my-bookings', statusFilter, page],
    queryFn: () =>
      fetchMyBookings({
        status: statusFilter || undefined,
        page,
        limit: 10,
      }),
    enabled: isAuthenticated,
  });

  const cancelMutation = useMutation({
    mutationFn: (bookingId: string) => cancelBooking(bookingId),
    onSuccess: (cancelled) => {
      setFeedback({
        type: 'ok',
        text: `Reservation cancelled. ${cancelled.items.length} seat(s) returned to available inventory.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['my-bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['event-seats', cancelled.eventId] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Unable to cancel booking.',
      });
    },
  });

  if (status === 'loading') {
    return (
      <main className="mx-auto max-w-4xl px-6 py-12">
        <div className="h-40 animate-pulse rounded-xl border border-slate-200 bg-slate-100" />
      </main>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  const bookings = bookingsQuery.data?.bookings ?? [];
  const meta = bookingsQuery.data?.meta;

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">My Bookings</h1>
          <p className="mt-1 text-sm text-slate-600">
            Track active seat holds, confirmed tickets, and cancelled or expired reservations.
          </p>
        </div>

        <select
          aria-label="Filter bookings by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as BookingStatus | '');
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
        >
          <option value="">All statuses</option>
          <option value={BookingStatus.PENDING_PAYMENT}>Pending Payment</option>
          <option value={BookingStatus.CONFIRMED}>Confirmed</option>
          <option value={BookingStatus.REFUND_PENDING}>Refund Pending</option>
          <option value={BookingStatus.CANCELLED}>Cancelled</option>
          <option value={BookingStatus.EXPIRED}>Expired</option>
        </select>
      </header>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {bookingsQuery.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="h-32 animate-pulse rounded-xl border border-slate-200 bg-slate-100"
            />
          ))}
        </div>
      ) : bookingsQuery.isError ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
          {bookingsQuery.error instanceof ApiClientError
            ? bookingsQuery.error.message
            : 'Failed to load your bookings.'}
        </div>
      ) : bookings.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <h2 className="text-lg font-semibold text-slate-900">No bookings found</h2>
          <p className="mt-1 text-sm text-slate-600">Browse upcoming events to reserve seats.</p>
          <Link
            href="/events"
            className="mt-4 inline-flex rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Browse events
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {bookings.map((booking) => {
            const remainingSec = getRemainingHoldSeconds(booking.expiresAt);
            const isPending = booking.status === BookingStatus.PENDING_PAYMENT;

            return (
              <article
                key={booking.id}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/bookings/${booking.id}`}
                        className="text-lg font-semibold text-slate-900 hover:text-indigo-600"
                      >
                        {booking.event?.title ?? 'Event Reservation'}
                      </Link>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getBookingStatusBadgeClass(booking.status)}`}
                      >
                        {booking.status}
                      </span>
                    </div>

                    {booking.event && (
                      <p className="text-xs text-slate-500">
                        {booking.event.venue
                          ? `${booking.event.venue.name}, ${booking.event.venue.city} · `
                          : ''}
                        {new Date(booking.event.startsAt).toLocaleString()}
                      </p>
                    )}

                    <p className="text-xs text-slate-600">
                      Seats ({booking.items.length}):{' '}
                      <span className="font-medium text-slate-800">
                        {booking.items
                          .map((i) => `${i.section}-${i.rowLabel}-${i.seatNumber}`)
                          .join(', ')}
                      </span>
                    </p>
                  </div>

                  <div className="text-right">
                    <div className="text-lg font-bold text-slate-900">
                      {formatMinorCurrency(booking.totalMinor, booking.currency)}
                    </div>
                    {isPending && (
                      <div className="mt-0.5 text-xs font-medium text-amber-700">
                        {remainingSec > 0
                          ? `Hold expires in ${formatCountdownSeconds(remainingSec)}`
                          : 'Hold time elapsed (awaiting expiry)'}
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                  <span className="text-xs text-slate-400">
                    Booked {new Date(booking.createdAt).toLocaleString()}
                  </span>
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/bookings/${booking.id}`}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      View details
                    </Link>
                    {isPending && (
                      <button
                        type="button"
                        disabled={cancelMutation.isPending}
                        onClick={() => cancelMutation.mutate(booking.id)}
                        className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                      >
                        Cancel hold
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}

          {meta && meta.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-sm text-slate-600">
              <span>
                Page {meta.page} of {meta.totalPages} ({meta.totalItems} total)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={meta.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={meta.page >= meta.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
