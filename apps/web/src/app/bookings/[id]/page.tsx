'use client';

import { BookingStatus } from '@eventx/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiClientError } from '@/lib/api-client';
import {
  cancelBooking,
  fetchBookingById,
  formatCountdownSeconds,
  getBookingStatusBadgeClass,
  getRemainingHoldSeconds,
} from '@/lib/bookings-api';
import { formatMinorCurrency } from '@/lib/inventory-api';
import { useAuth } from '@/providers/auth-provider';

export default function BookingDetailsPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status, isAuthenticated } = useAuth();
  const bookingId = params?.id ?? '';

  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  const bookingQuery = useQuery({
    queryKey: ['booking', bookingId],
    queryFn: () => fetchBookingById(bookingId),
    enabled: isAuthenticated && bookingId.length > 0,
  });

  const booking = bookingQuery.data;

  useEffect(() => {
    if (!booking || booking.status !== BookingStatus.PENDING_PAYMENT) {
      setRemainingSeconds(null);
      return;
    }

    const updateTimer = () => {
      const next = getRemainingHoldSeconds(booking.expiresAt);
      setRemainingSeconds(next);
      return next;
    };

    const initial = updateTimer();
    if (initial <= 0) {
      return;
    }

    const timer = setInterval(() => {
      const next = updateTimer();
      if (next <= 0) {
        clearInterval(timer);
        void queryClient.invalidateQueries({ queryKey: ['booking', bookingId] });
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [booking, bookingId, queryClient]);

  const cancelMutation = useMutation({
    mutationFn: () => cancelBooking(bookingId),
    onSuccess: (cancelled) => {
      setFeedback({
        type: 'ok',
        text: 'Reservation cancelled cleanly. Held seats are now available again.',
      });
      void queryClient.invalidateQueries({ queryKey: ['booking', bookingId] });
      void queryClient.invalidateQueries({ queryKey: ['my-bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['event-seats', cancelled.eventId] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Unable to cancel reservation.',
      });
    },
  });

  if (status === 'loading' || (isAuthenticated && bookingQuery.isLoading)) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-12">
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-slate-100" />
      </main>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  if (bookingQuery.isError || !booking) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-12">
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <h1 className="text-xl font-bold text-slate-900">Booking unavailable</h1>
          <p className="mt-2 text-sm text-slate-600">
            {bookingQuery.error instanceof ApiClientError
              ? bookingQuery.error.message
              : 'This reservation could not be loaded.'}
          </p>
          <Link
            href="/bookings"
            className="mt-5 inline-flex rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Back to my bookings
          </Link>
        </div>
      </main>
    );
  }

  const isPending = booking.status === BookingStatus.PENDING_PAYMENT;
  const countdownText = remainingSeconds !== null ? formatCountdownSeconds(remainingSeconds) : null;

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Link
          href="/bookings"
          className="inline-flex text-sm font-medium text-indigo-600 hover:text-indigo-700"
        >
          &larr; My bookings
        </Link>
        <span className="font-mono text-xs text-slate-400">ID: {booking.id}</span>
      </div>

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

      <article className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${getBookingStatusBadgeClass(booking.status)}`}
              >
                {booking.status}
              </span>
              {isPending && countdownText && (
                <span className="rounded-full bg-amber-100 px-3 py-0.5 text-xs font-bold text-amber-900">
                  {remainingSeconds === 0 ? 'Hold expired' : `Hold expires in ${countdownText}`}
                </span>
              )}
            </div>

            <h1 className="text-2xl font-bold text-slate-900">
              {booking.event?.title ?? 'Event Booking'}
            </h1>
            {booking.event && (
              <p className="text-sm text-slate-600">
                {booking.event.venue
                  ? `${booking.event.venue.name} · ${booking.event.venue.address}, ${booking.event.venue.city}`
                  : ''}
              </p>
            )}
          </div>

          <div className="text-right">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Authoritative Total
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900">
              {formatMinorCurrency(booking.totalMinor, booking.currency)}
            </div>
          </div>
        </div>

        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Reserved Seats ({booking.items.length})
          </h2>
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {booking.items.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div>
                  <span className="font-semibold text-slate-900">
                    Section {item.section} · Row {item.rowLabel} · Seat {item.seatNumber}
                  </span>
                  <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                    {item.seatCategory}
                  </span>
                </div>
                <span className="font-semibold text-slate-900">
                  {formatMinorCurrency(item.unitPriceMinor, item.currency)}
                </span>
              </div>
            ))}
          </div>
        </section>

        {isPending && (
          <div className="space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/70 p-4">
            <div className="text-sm text-indigo-950">
              <strong>Seats Held Temporarily:</strong> Your selected seats are locked under your
              account until <strong>{new Date(booking.expiresAt).toLocaleTimeString()}</strong>.
              Sandbox payment processing will attach here in <strong>Phase 6</strong>.
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled
                className="cursor-not-allowed rounded-lg bg-indigo-400 px-4 py-2 text-xs font-semibold text-white"
              >
                Complete Payment (Phase 6)
              </button>

              <button
                type="button"
                disabled={cancelMutation.isPending}
                onClick={() => cancelMutation.mutate()}
                className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
              >
                {cancelMutation.isPending ? 'Cancelling...' : 'Cancel reservation & release seats'}
              </button>
            </div>
          </div>
        )}

        {booking.status === BookingStatus.EXPIRED && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            This reservation expired automatically before payment completion and its seats were
            released back to general availability.{' '}
            {booking.event && (
              <Link href={`/events/${booking.event.slug}`} className="font-semibold underline">
                Select seats again
              </Link>
            )}
          </div>
        )}

        {booking.status === BookingStatus.CANCELLED && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
            Cancelled on{' '}
            {booking.cancelledAt ? new Date(booking.cancelledAt).toLocaleString() : 'N/A'}.{' '}
            {booking.event && (
              <Link
                href={`/events/${booking.event.slug}`}
                className="font-semibold text-indigo-600 underline"
              >
                Return to event
              </Link>
            )}
          </div>
        )}
      </article>
    </main>
  );
}
