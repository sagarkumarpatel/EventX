'use client';

import { BookingStatus, NotificationStatus, PaymentStatus, UserRole } from '@eventx/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  fetchAdminBookings,
  fetchAdminEventOverview,
  fetchAdminNotifications,
  fetchAdminPayments,
} from '@/lib/admin-api';
import { ApiClientError } from '@/lib/api-client';
import { formatMinorCurrency } from '@/lib/inventory-api';
import { getPaymentStatusBadgeClass, refundPayment } from '@/lib/payments-api';
import { useAuth } from '@/providers/auth-provider';

type EventAdminTab = 'overview' | 'bookings' | 'payments' | 'refunds' | 'notifications';

const VALID_TABS = new Set<EventAdminTab>([
  'overview',
  'bookings',
  'payments',
  'refunds',
  'notifications',
]);

export default function AdminEventDetailPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, status, isAuthenticated } = useAuth();
  const eventId = params?.id ?? '';

  const initialTab = searchParams.get('tab') as EventAdminTab | null;
  const [activeTab, setActiveTab] = useState<EventAdminTab>(
    initialTab && VALID_TABS.has(initialTab) ? initialTab : 'overview',
  );
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [bookingStatusFilter, setBookingStatusFilter] = useState<BookingStatus | ''>('');
  const [bookingPage, setBookingPage] = useState(1);

  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<PaymentStatus | ''>('');
  const [paymentFrom, setPaymentFrom] = useState('');
  const [paymentTo, setPaymentTo] = useState('');
  const [paymentPage, setPaymentPage] = useState(1);

  const [refundStatusFilter, setRefundStatusFilter] = useState<PaymentStatus | ''>('');
  const [refundPage, setRefundPage] = useState(1);

  const [notifStatusFilter, setNotifStatusFilter] = useState<NotificationStatus | ''>('');
  const [notifSearch, setNotifSearch] = useState('');
  const [notifPage, setNotifPage] = useState(1);

  const isAdmin = isAuthenticated && user?.role === UserRole.ADMIN;

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  const overviewQuery = useQuery({
    queryKey: ['admin-event-overview', eventId],
    queryFn: () => fetchAdminEventOverview(eventId),
    enabled: isAdmin && eventId.length > 0,
  });

  const bookingsQuery = useQuery({
    queryKey: ['admin-event-bookings', eventId, bookingStatusFilter, bookingPage],
    queryFn: () =>
      fetchAdminBookings({
        eventId,
        status: bookingStatusFilter || undefined,
        page: bookingPage,
        limit: 10,
      }),
    enabled: isAdmin && eventId.length > 0 && activeTab === 'bookings',
  });

  const paymentsQuery = useQuery({
    queryKey: [
      'admin-event-payments',
      eventId,
      paymentSearch,
      paymentStatusFilter,
      paymentFrom,
      paymentTo,
      paymentPage,
    ],
    queryFn: () =>
      fetchAdminPayments({
        eventId,
        search: paymentSearch || undefined,
        status: paymentStatusFilter || undefined,
        from: paymentFrom ? new Date(`${paymentFrom}T00:00:00.000Z`).toISOString() : undefined,
        to: paymentTo ? new Date(`${paymentTo}T23:59:59.999Z`).toISOString() : undefined,
        page: paymentPage,
        limit: 10,
      }),
    enabled: isAdmin && eventId.length > 0 && activeTab === 'payments',
  });

  const refundsQuery = useQuery({
    queryKey: ['admin-event-refunds', eventId, refundStatusFilter, refundPage],
    queryFn: () =>
      fetchAdminPayments({
        eventId,
        refundOnly: !refundStatusFilter,
        status: refundStatusFilter || undefined,
        page: refundPage,
        limit: 10,
      }),
    enabled: isAdmin && eventId.length > 0 && activeTab === 'refunds',
  });

  const notificationsQuery = useQuery({
    queryKey: ['admin-event-notifications', eventId, notifStatusFilter, notifSearch, notifPage],
    queryFn: () =>
      fetchAdminNotifications({
        eventId,
        status: notifStatusFilter || undefined,
        search: notifSearch || undefined,
        page: notifPage,
        limit: 10,
      }),
    enabled: isAdmin && eventId.length > 0 && activeTab === 'notifications',
  });

  const refundMutation = useMutation({
    mutationFn: ({ paymentId, reason }: { paymentId: string; reason: string }) =>
      refundPayment(paymentId, reason),
    onSuccess: (refunded) => {
      setFeedback({
        type: 'ok',
        text: `Refunded ${formatMinorCurrency(refunded.refundedMinor, refunded.currency)} cleanly.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-event-overview', eventId] });
      void queryClient.invalidateQueries({ queryKey: ['admin-event-bookings', eventId] });
      void queryClient.invalidateQueries({ queryKey: ['admin-event-payments', eventId] });
      void queryClient.invalidateQueries({ queryKey: ['admin-event-refunds', eventId] });
      void queryClient.invalidateQueries({ queryKey: ['admin-event-notifications', eventId] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to process refund.',
      });
    },
  });

  if (status === 'loading') {
    return (
      <main className="mx-auto max-w-6xl px-6 py-12">
        <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-slate-100" />
      </main>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  if (!isAdmin) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-12">
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
          Access denied. Administrator role is required.
        </div>
      </main>
    );
  }

  if (overviewQuery.isLoading) {
    return (
      <main className="mx-auto max-w-6xl px-6 py-10">
        <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-slate-100" />
      </main>
    );
  }

  if (overviewQuery.isError || !overviewQuery.data) {
    return (
      <main className="mx-auto max-w-4xl px-6 py-10">
        <Link href="/admin" className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
          &larr; Back to Admin Dashboard
        </Link>
        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
          Unable to load event management details.
        </div>
      </main>
    );
  }

  const { event, paymentTotals, notificationCount, pendingCancellationRequests } =
    overviewQuery.data;

  const tabs: Array<{ id: EventAdminTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'bookings', label: 'Bookings' },
    { id: 'payments', label: 'Payments' },
    { id: 'refunds', label: 'Refunds' },
    { id: 'notifications', label: `Notifications (${notificationCount})` },
  ];

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link href="/admin" className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
            &larr; Back to Admin Dashboard
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">{event.title}</h1>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
              {event.status}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {event.venueName} ({event.venueCity}) · {new Date(event.startsAt).toLocaleString()} ·
            Organizer: {event.organizerName} ({event.organizerEmail})
          </p>
        </div>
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

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
                activeTab === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* OVERVIEW TAB */}
        {activeTab === 'overview' && (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Confirmed Bookings</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">
                {event.confirmedBookings}{' '}
                <span className="text-sm font-normal text-slate-500">/ {event.totalBookings}</span>
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Gross Collected</p>
              <p className="mt-1 text-2xl font-bold text-emerald-700">
                {formatMinorCurrency(paymentTotals.grossCollectedMinor, 'USD')}
              </p>
              <p className="text-xs text-slate-500">
                {paymentTotals.successfulCount} succeeded payment(s)
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Total Refunded</p>
              <p className="mt-1 text-2xl font-bold text-indigo-700">
                {formatMinorCurrency(paymentTotals.totalRefundedMinor, 'USD')}
              </p>
              <p className="text-xs text-slate-500">
                {paymentTotals.refundedCount} refunded · {paymentTotals.refundPendingCount} pending
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Net Collected</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">
                {formatMinorCurrency(paymentTotals.netCollectedMinor, 'USD')}
              </p>
              <p className="text-xs text-slate-500">
                {pendingCancellationRequests} pending cancel request(s)
              </p>
            </div>
          </div>
        )}

        {/* BOOKINGS TAB */}
        {activeTab === 'bookings' && (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap gap-3">
              <select
                aria-label="Filter event bookings by status"
                value={bookingStatusFilter}
                onChange={(e) => {
                  setBookingStatusFilter(e.target.value as BookingStatus | '');
                  setBookingPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
              >
                <option value="">All booking statuses</option>
                <option value={BookingStatus.CONFIRMED}>CONFIRMED</option>
                <option value={BookingStatus.PENDING_PAYMENT}>PENDING_PAYMENT</option>
                <option value={BookingStatus.REFUND_PENDING}>REFUND_PENDING</option>
                <option value={BookingStatus.CANCELLED}>CANCELLED</option>
                <option value={BookingStatus.EXPIRED}>EXPIRED</option>
              </select>
            </div>

            {bookingsQuery.isLoading ? (
              <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
            ) : (bookingsQuery.data?.bookings ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">No bookings found for this event.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                  <thead className="text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">Booking</th>
                      <th className="py-2 pr-4">Customer</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 pr-4">Total</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(bookingsQuery.data?.bookings ?? []).map((b) => {
                      const canRefund =
                        b.latestPayment &&
                        (b.latestPayment.status === PaymentStatus.SUCCEEDED ||
                          b.latestPayment.status === PaymentStatus.REFUND_PENDING);
                      return (
                        <tr key={b.id}>
                          <td className="py-2.5 pr-4 text-xs text-slate-600">
                            <div className="font-mono text-slate-900">{b.id.slice(0, 8)}...</div>
                            <div>{b.itemCount} seat(s)</div>
                          </td>
                          <td className="py-2.5 pr-4 text-xs text-slate-700">
                            <div className="font-medium text-slate-900">{b.userFullName}</div>
                            <div>{b.userEmail}</div>
                          </td>
                          <td className="py-2.5 pr-4">
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                              {b.status}
                            </span>
                          </td>
                          <td className="py-2.5 pr-4 font-semibold text-slate-900">
                            {formatMinorCurrency(b.totalMinor, b.currency)}
                          </td>
                          <td className="py-2.5 text-right">
                            {canRefund && b.latestPayment ? (
                              <button
                                type="button"
                                disabled={refundMutation.isPending}
                                onClick={() =>
                                  refundMutation.mutate({
                                    paymentId: b.latestPayment!.id,
                                    reason: 'Admin refund from event management',
                                  })
                                }
                                className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                              >
                                Refund Customer
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">
                                {b.latestPayment?.status ?? 'No payment'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* PAYMENTS TAB */}
        {activeTab === 'payments' && (
          <div className="mt-4 space-y-4">
            {paymentsQuery.data && (
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <span className="text-slate-500">Successful Payments</span>
                  <p className="mt-0.5 text-base font-bold text-emerald-700">
                    {paymentsQuery.data.totals.successfulCount} (
                    {formatMinorCurrency(paymentsQuery.data.totals.grossCollectedMinor, 'USD')})
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <span className="text-slate-500">Total Refunds</span>
                  <p className="mt-0.5 text-base font-bold text-indigo-700">
                    {formatMinorCurrency(paymentsQuery.data.totals.totalRefundedMinor, 'USD')}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <span className="text-slate-500">Net Collected</span>
                  <p className="mt-0.5 text-base font-bold text-slate-900">
                    {formatMinorCurrency(paymentsQuery.data.totals.netCollectedMinor, 'USD')}
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-3">
              <input
                type="search"
                placeholder="Search customer or transaction ID..."
                value={paymentSearch}
                onChange={(e) => {
                  setPaymentSearch(e.target.value);
                  setPaymentPage(1);
                }}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
              <select
                value={paymentStatusFilter}
                onChange={(e) => {
                  setPaymentStatusFilter(e.target.value as PaymentStatus | '');
                  setPaymentPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
              >
                <option value="">All payment statuses</option>
                {Object.values(PaymentStatus).map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              <input
                type="date"
                aria-label="Payment from date"
                value={paymentFrom}
                onChange={(e) => {
                  setPaymentFrom(e.target.value);
                  setPaymentPage(1);
                }}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
              />
              <input
                type="date"
                aria-label="Payment to date"
                value={paymentTo}
                onChange={(e) => {
                  setPaymentTo(e.target.value);
                  setPaymentPage(1);
                }}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
              />
            </div>

            {paymentsQuery.isLoading ? (
              <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
            ) : (paymentsQuery.data?.payments ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">No payments recorded for this event.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                  <thead className="text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">Transaction / Booking</th>
                      <th className="py-2 pr-4">Customer</th>
                      <th className="py-2 pr-4">Method</th>
                      <th className="py-2 pr-4">Amount</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(paymentsQuery.data?.payments ?? []).map((p) => (
                      <tr key={p.id}>
                        <td className="py-2.5 pr-4 text-xs">
                          <div className="font-mono text-slate-900">
                            {p.providerPaymentId ?? p.providerOrderId}
                          </div>
                          <div className="text-slate-500">
                            Booking: {p.bookingId.slice(0, 8)}...
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 text-xs">
                          <div className="font-medium text-slate-900">{p.userFullName}</div>
                          <div className="text-slate-500">{p.userEmail}</div>
                        </td>
                        <td className="py-2.5 pr-4 text-xs uppercase text-slate-600">
                          {p.provider}
                        </td>
                        <td className="py-2.5 pr-4 font-semibold text-slate-900">
                          {formatMinorCurrency(p.amountMinor, p.currency)}
                        </td>
                        <td className="py-2.5 pr-4">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${getPaymentStatusBadgeClass(p.status)}`}
                          >
                            {p.status}
                          </span>
                        </td>
                        <td className="py-2.5 text-xs text-slate-500">
                          {new Date(p.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* REFUNDS TAB */}
        {activeTab === 'refunds' && (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap gap-3">
              <select
                value={refundStatusFilter}
                onChange={(e) => {
                  setRefundStatusFilter(e.target.value as PaymentStatus | '');
                  setRefundPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
              >
                <option value="">All refund-related statuses</option>
                <option value={PaymentStatus.REFUND_PENDING}>REFUND_PENDING</option>
                <option value={PaymentStatus.REFUND_FAILED}>REFUND_FAILED</option>
                <option value={PaymentStatus.REFUNDED}>REFUNDED</option>
                <option value={PaymentStatus.FAILED}>FAILED</option>
              </select>
            </div>

            {refundsQuery.isLoading ? (
              <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
            ) : (refundsQuery.data?.payments ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">
                No refunds or failed transactions for this event.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                  <thead className="text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">Booking / Ref</th>
                      <th className="py-2 pr-4">Customer</th>
                      <th className="py-2 pr-4">Refund Amount</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 pr-4">Refund Date</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(refundsQuery.data?.payments ?? []).map((p) => (
                      <tr key={p.id}>
                        <td className="py-2.5 pr-4 text-xs">
                          <div className="font-mono text-slate-900">
                            {p.bookingId.slice(0, 8)}...
                          </div>
                          <div className="text-slate-500">
                            {p.providerRefundId ?? p.providerPaymentId ?? 'N/A'}
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 text-xs">
                          <div className="font-medium text-slate-900">{p.userFullName}</div>
                          <div className="text-slate-500">{p.userEmail}</div>
                        </td>
                        <td className="py-2.5 pr-4 font-semibold text-slate-900">
                          {formatMinorCurrency(
                            p.refundedMinor > 0 ? p.refundedMinor : p.amountMinor,
                            p.currency,
                          )}
                        </td>
                        <td className="py-2.5 pr-4">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${getPaymentStatusBadgeClass(p.status)}`}
                          >
                            {p.status}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-slate-500">
                          {p.refundedAt ? new Date(p.refundedAt).toLocaleString() : 'Pending'}
                        </td>
                        <td className="py-2.5 text-right">
                          {p.status === PaymentStatus.REFUND_PENDING ||
                          p.status === PaymentStatus.REFUND_FAILED ? (
                            <button
                              type="button"
                              disabled={refundMutation.isPending}
                              onClick={() =>
                                refundMutation.mutate({
                                  paymentId: p.id,
                                  reason: p.refundReason ?? 'Admin retry event refund',
                                })
                              }
                              className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                            >
                              Retry Refund
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">
                              {p.refundReason ?? p.failureReason ?? '—'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* NOTIFICATIONS TAB */}
        {activeTab === 'notifications' && (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap gap-3">
              <input
                type="search"
                placeholder="Search email or subject..."
                value={notifSearch}
                onChange={(e) => {
                  setNotifSearch(e.target.value);
                  setNotifPage(1);
                }}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
              <select
                value={notifStatusFilter}
                onChange={(e) => {
                  setNotifStatusFilter(e.target.value as NotificationStatus | '');
                  setNotifPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
              >
                <option value="">All notification statuses</option>
                <option value={NotificationStatus.SENT}>SENT</option>
                <option value={NotificationStatus.PENDING}>PENDING</option>
                <option value={NotificationStatus.FAILED}>FAILED</option>
              </select>
            </div>

            {notificationsQuery.isLoading ? (
              <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
            ) : (notificationsQuery.data?.notifications ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">No notifications recorded for this event.</p>
            ) : (
              <ul className="space-y-2.5">
                {(notificationsQuery.data?.notifications ?? []).map((n) => (
                  <li
                    key={n.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono font-semibold text-indigo-700">
                          {n.eventType}
                        </span>
                        <span className="font-semibold text-slate-900">{n.subject}</span>
                      </div>
                      <span className="rounded-full bg-white px-2 py-0.5 font-semibold text-slate-700">
                        {n.status}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-600">
                      To: {n.userFullName ?? 'Customer'} ({n.recipientEmail}) ·{' '}
                      {new Date(n.createdAt).toLocaleString()}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
