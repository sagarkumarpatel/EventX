'use client';

import { BookingStatus, PaymentStatus } from '@eventx/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiClientError } from '@/lib/api-client';
import {
  cancelBooking,
  fetchBookingById,
  formatCountdownSeconds,
  generateIdempotencyKey,
  getBookingStatusBadgeClass,
  getRemainingHoldSeconds,
} from '@/lib/bookings-api';
import { formatMinorCurrency } from '@/lib/inventory-api';
import {
  createPaymentOrder,
  fetchMyPayments,
  findLatestAttemptForBooking,
  getPaymentStatusBadgeClass,
  refundFormSchema,
  refundPayment,
  simulateSandboxPayment,
  verifyPaymentStatus,
} from '@/lib/payments-api';
import { useAuth } from '@/providers/auth-provider';

export default function BookingDetailsPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status, isAuthenticated } = useAuth();
  const bookingId = params?.id ?? '';

  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [paymentAttemptKey, setPaymentAttemptKey] = useState<string>(() =>
    generateIdempotencyKey(),
  );
  const [refundReason, setRefundReason] = useState<string>('');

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

  const paymentsQuery = useQuery({
    queryKey: ['booking-payments', bookingId],
    queryFn: () => fetchMyPayments({ bookingId, limit: 20 }),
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
      void queryClient.invalidateQueries({ queryKey: ['booking-payments', bookingId] });
      void queryClient.invalidateQueries({ queryKey: ['event-seats', cancelled.eventId] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Unable to cancel reservation.',
      });
    },
  });

  const createOrderMutation = useMutation({
    mutationFn: () => createPaymentOrder(bookingId, paymentAttemptKey),
    onSuccess: (created) => {
      setPaymentAttemptKey(generateIdempotencyKey());
      setFeedback({
        type: 'ok',
        text: `Payment order ${created.providerOrderId} initiated (Attempt #${created.attemptNumber}). Complete sandbox authorization below.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['booking-payments', bookingId] });
      void queryClient.invalidateQueries({ queryKey: ['my-payments'] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to initiate payment order.',
      });
      void queryClient.invalidateQueries({ queryKey: ['booking', bookingId] });
      void queryClient.invalidateQueries({ queryKey: ['booking-payments', bookingId] });
    },
  });

  const sandboxPayMutation = useMutation({
    mutationFn: ({
      paymentId,
      outcome,
      failureReason,
    }: {
      paymentId: string;
      outcome: 'SUCCEEDED' | 'FAILED';
      failureReason?: string;
    }) => simulateSandboxPayment(paymentId, outcome, failureReason),
    onSuccess: (result) => {
      setFeedback({
        type: result.outcome === 'FAILED' ? 'err' : 'ok',
        text:
          result.outcome === 'CONFIRMED' || result.outcome === 'LATE_PAYMENT_RECOVERED'
            ? 'Signed webhook verified! Payment succeeded and seats are confirmed as BOOKED.'
            : result.outcome === 'LATE_PAYMENT_AUTO_REFUNDED'
              ? 'Hold expired and seats were taken — payment was automatically refunded.'
              : 'Payment declined by sandbox gateway. Your seats remain held until expiry so you can retry.',
      });
      void queryClient.invalidateQueries({ queryKey: ['booking', bookingId] });
      void queryClient.invalidateQueries({ queryKey: ['booking-payments', bookingId] });
      void queryClient.invalidateQueries({ queryKey: ['my-bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['my-payments'] });
      if (booking?.eventId) {
        void queryClient.invalidateQueries({ queryKey: ['event-seats', booking.eventId] });
      }
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Webhook simulation failed.',
      });
    },
  });

  const verifyMutation = useMutation({
    mutationFn: (paymentId: string) => verifyPaymentStatus(paymentId),
    onSuccess: (res) => {
      setFeedback({
        type: 'ok',
        text: `Gateway status verified: ${res.providerStatus}${res.synchronized ? ' (synchronized)' : ''}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['booking', bookingId] });
      void queryClient.invalidateQueries({ queryKey: ['booking-payments', bookingId] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Verification failed.',
      });
    },
  });

  const refundMutation = useMutation({
    mutationFn: ({ paymentId, reason }: { paymentId: string; reason: string }) =>
      refundPayment(paymentId, reason),
    onSuccess: () => {
      setRefundReason('');
      setFeedback({
        type: 'ok',
        text: 'Payment refunded and seats returned to available inventory.',
      });
      void queryClient.invalidateQueries({ queryKey: ['booking', bookingId] });
      void queryClient.invalidateQueries({ queryKey: ['booking-payments', bookingId] });
      void queryClient.invalidateQueries({ queryKey: ['my-bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['my-payments'] });
      if (booking?.eventId) {
        void queryClient.invalidateQueries({ queryKey: ['event-seats', booking.eventId] });
      }
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Unable to process refund.',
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
  const paymentAttempts = paymentsQuery.data?.payments ?? [];
  const latestPayment = findLatestAttemptForBooking(paymentAttempts);
  const activePayment =
    latestPayment &&
    (latestPayment.status === PaymentStatus.PENDING ||
      latestPayment.status === PaymentStatus.PROCESSING)
      ? latestPayment
      : null;
  const settledPayment = paymentAttempts.find((p) => p.status === PaymentStatus.SUCCEEDED) ?? null;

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
          {booking.status === BookingStatus.REFUND_PENDING && (
            <div className="rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-900">
              This event was cancelled by the organizer. Your booking and payment records are
              preserved, and your refund is currently <strong>REFUND_PENDING</strong> awaiting
              gateway confirmation.
            </div>
          )}

          {booking.status === BookingStatus.CANCELLED &&
            latestPayment?.status === PaymentStatus.REFUNDED && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
                This booking has been refunded (
                <strong>
                  {formatMinorCurrency(
                    latestPayment.refundedMinor ?? latestPayment.amountMinor,
                    latestPayment.currency,
                  )}
                </strong>
                ). All ticket and transaction records remain available below.
              </div>
            )}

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
          <div className="space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/70 p-5">
            <div className="text-sm text-indigo-950">
              <strong>Seats Held Temporarily:</strong> Reserved until{' '}
              <strong>{new Date(booking.expiresAt).toLocaleTimeString()}</strong>. Completion relies
              strictly on signed gateway webhook verification—never browser redirects.
            </div>

            {latestPayment?.status === PaymentStatus.FAILED && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                Attempt #{latestPayment.attemptNumber} failed:{' '}
                {latestPayment.failureReason ?? 'Payment declined'}. You can retry safely below.
              </div>
            )}

            {activePayment ? (
              <div className="space-y-3 rounded-lg border border-indigo-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900">
                    Sandbox Gateway Checkout · Attempt #{activePayment.attemptNumber}
                  </span>
                  <span className="font-mono text-slate-500">{activePayment.providerOrderId}</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={sandboxPayMutation.isPending}
                    onClick={() =>
                      sandboxPayMutation.mutate({
                        paymentId: activePayment.id,
                        outcome: 'SUCCEEDED',
                      })
                    }
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {sandboxPayMutation.isPending
                      ? 'Processing webhook...'
                      : `Complete Sandbox Payment (${formatMinorCurrency(booking.totalMinor, booking.currency)})`}
                  </button>

                  <button
                    type="button"
                    disabled={sandboxPayMutation.isPending}
                    onClick={() =>
                      sandboxPayMutation.mutate({
                        paymentId: activePayment.id,
                        outcome: 'FAILED',
                        failureReason: 'Simulated card decline',
                      })
                    }
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
                  >
                    Simulate Card Decline
                  </button>

                  <button
                    type="button"
                    disabled={verifyMutation.isPending}
                    onClick={() => verifyMutation.mutate(activePayment.id)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                  >
                    {verifyMutation.isPending ? 'Verifying...' : 'Verify with gateway'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={createOrderMutation.isPending || remainingSeconds === 0}
                  onClick={() => createOrderMutation.mutate()}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {createOrderMutation.isPending
                    ? 'Creating payment order...'
                    : latestPayment?.status === PaymentStatus.FAILED
                      ? `Retry Payment (${formatMinorCurrency(booking.totalMinor, booking.currency)})`
                      : `Proceed to Pay (${formatMinorCurrency(booking.totalMinor, booking.currency)})`}
                </button>

                <button
                  type="button"
                  disabled={cancelMutation.isPending}
                  onClick={() => cancelMutation.mutate()}
                  className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                >
                  {cancelMutation.isPending
                    ? 'Cancelling...'
                    : 'Cancel reservation & release seats'}
                </button>
              </div>
            )}
          </div>
        )}

        {booking.status === BookingStatus.CONFIRMED && (
          <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
            <div className="text-sm text-emerald-950">
              <strong>Booking Confirmed!</strong> Confirmed on{' '}
              {booking.confirmedAt ? new Date(booking.confirmedAt).toLocaleString() : 'N/A'}. Your
              seats are locked as <strong>BOOKED</strong>.
            </div>

            {settledPayment && (
              <div className="space-y-2 rounded-lg border border-emerald-200 bg-white p-4">
                <div className="text-xs font-semibold text-slate-800">
                  Request Auditable Refund (
                  {formatMinorCurrency(settledPayment.amountMinor, settledPayment.currency)})
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="Reason for refund (min 3 characters)"
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                    className="min-w-[240px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={refundMutation.isPending}
                    onClick={() => {
                      const parsed = refundFormSchema.safeParse({ reason: refundReason });
                      if (!parsed.success) {
                        setFeedback({
                          type: 'err',
                          text: parsed.error.issues[0]?.message ?? 'Invalid refund reason.',
                        });
                        return;
                      }
                      refundMutation.mutate({
                        paymentId: settledPayment.id,
                        reason: parsed.data.reason,
                      });
                    }}
                    className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-60"
                  >
                    {refundMutation.isPending ? 'Processing refund...' : 'Refund & release seats'}
                  </button>
                </div>
              </div>
            )}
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

        {paymentAttempts.length > 0 && (
          <section className="space-y-2 border-t border-slate-100 pt-5">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Payment Attempts ({paymentAttempts.length})
            </h2>
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {paymentAttempts.map((attempt) => (
                <div
                  key={attempt.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-800">
                      Attempt #{attempt.attemptNumber}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-semibold ${getPaymentStatusBadgeClass(attempt.status)}`}
                    >
                      {attempt.status}
                    </span>
                    <span className="font-mono text-slate-500">{attempt.providerOrderId}</span>
                  </div>
                  <span className="font-semibold text-slate-900">
                    {formatMinorCurrency(attempt.amountMinor, attempt.currency)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </article>
    </main>
  );
}
