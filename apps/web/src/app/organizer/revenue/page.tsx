'use client';

import { PaymentStatus, UserRole } from '@eventx/shared-types';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { fetchMyEvents } from '@/lib/events-api';
import { formatMinorCurrency } from '@/lib/inventory-api';
import {
  fetchOrganizerPaymentRecords,
  fetchOrganizerRevenueOverview,
  getPaymentStatusBadgeClass,
} from '@/lib/payments-api';
import { useAuth } from '@/providers/auth-provider';

export default function OrganizerRevenuePage() {
  const router = useRouter();
  const { user, status, isAuthenticated } = useAuth();
  const [selectedEventId, setSelectedEventId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [activeTab, setActiveTab] = useState<'payments' | 'refunds'>('payments');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<PaymentStatus | ''>('');
  const [page, setPage] = useState(1);

  const canManage = isAuthenticated && user?.role === UserRole.ORGANIZER;

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  const fromIso = fromDate ? new Date(`${fromDate}T00:00:00.000Z`).toISOString() : undefined;
  const toIso = toDate ? new Date(`${toDate}T23:59:59.999Z`).toISOString() : undefined;

  const eventsQuery = useQuery({
    queryKey: ['organizer-events-filter'],
    queryFn: () => fetchMyEvents({ limit: 100 }),
    enabled: canManage,
  });

  const overviewQuery = useQuery({
    queryKey: ['organizer-revenue-overview', { selectedEventId, fromIso, toIso }],
    queryFn: () =>
      fetchOrganizerRevenueOverview({
        ...(selectedEventId ? { eventId: selectedEventId } : {}),
        ...(fromIso ? { from: fromIso } : {}),
        ...(toIso ? { to: toIso } : {}),
      }),
    enabled: canManage,
  });

  const recordsQuery = useQuery({
    queryKey: [
      'organizer-payment-records',
      { selectedEventId, fromIso, toIso, activeTab, appliedSearch, statusFilter, page },
    ],
    queryFn: () =>
      fetchOrganizerPaymentRecords({
        ...(selectedEventId ? { eventId: selectedEventId } : {}),
        ...(fromIso ? { from: fromIso } : {}),
        ...(toIso ? { to: toIso } : {}),
        ...(activeTab === 'refunds' ? { refundOnly: true } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(appliedSearch ? { search: appliedSearch } : {}),
        page,
        limit: 10,
      }),
    enabled: canManage,
  });

  if (status === 'loading') {
    return (
      <main className="mx-auto max-w-6xl px-6 py-12">
        <p className="text-sm text-slate-600">Loading revenue analytics...</p>
      </main>
    );
  }

  if (!canManage) {
    return (
      <main className="mx-auto max-w-2xl px-6 py-12">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
          <h1 className="text-lg font-bold">Organizer Access Required</h1>
          <p className="mt-1 text-sm">
            Your account role is <strong>{user?.role ?? 'GUEST'}</strong>. Only dedicated ORGANIZER
            accounts can access their event revenue and transaction records.
          </p>
        </div>
      </main>
    );
  }

  const summary = overviewQuery.data?.summary;
  const eventRows = overviewQuery.data?.events ?? [];
  const myEvents = eventsQuery.data?.events ?? [];
  const records = recordsQuery.data?.records ?? [];
  const meta = recordsQuery.data?.meta;
  const currency = summary?.currency ?? 'USD';

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Organizer Revenue</h1>
          <p className="mt-1 text-sm text-slate-600">
            Track gross ticket collections, completed refunds, net revenue, and event-wise financial
            performance for your events.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/organizer"
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            + Add Events
          </Link>
          <Link
            href="/organizer/events"
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            My All Events
          </Link>
        </div>
      </header>

      {/* Filters */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="grid gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Filter by Event
            </label>
            <select
              aria-label="Filter by event"
              value={selectedEventId}
              onChange={(e) => {
                setSelectedEventId(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">All My Events</option>
              {myEvents.map((evt) => (
                <option key={evt.id} value={evt.id}>
                  {evt.title} ({evt.status})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">From (UTC)</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">To (UTC)</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => {
                setSelectedEventId('');
                setFromDate('');
                setToDate('');
                setSearchInput('');
                setAppliedSearch('');
                setStatusFilter('');
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Reset Filters
            </button>
          </div>
        </div>
      </section>

      {/* Overall Financial Overview */}
      <section className="space-y-3">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Gross Revenue
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {formatMinorCurrency(summary?.totalRevenueMinor ?? 0, currency)}
            </p>
            <p className="mt-1 text-xs text-slate-500">Verified paid collections</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Successful Payments
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {summary?.totalSuccessfulPayments ?? 0}
            </p>
            <p className="mt-1 text-xs text-slate-500">Excludes pending/failed</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Tickets Sold
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {summary?.totalTicketsSold ?? 0}
            </p>
            <p className="mt-1 text-xs text-slate-500">Confirmed paid seats</p>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-rose-700">
              Completed Refunds
            </p>
            <p className="mt-1 text-2xl font-bold text-rose-800">
              {formatMinorCurrency(summary?.totalRefundsMinor ?? 0, currency)}
            </p>
            <p className="mt-1 text-xs text-rose-600">Deducted from gross</p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
              Net Revenue
            </p>
            <p className="mt-1 text-2xl font-bold text-emerald-900">
              {formatMinorCurrency(summary?.netRevenueMinor ?? 0, currency)}
            </p>
            <p className="mt-1 text-xs text-emerald-700">Gross minus completed refunds</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
          <span>
            Note: Net revenue reflects gross verified collections minus completed refunds. Platform
            fees, taxes, and payout settlements are not tracked or deducted here.
          </span>
          <div className="flex items-center gap-3 font-semibold">
            <span className="text-amber-700">
              Pending Refunds: {summary?.refundPendingCount ?? 0} (
              {formatMinorCurrency(summary?.refundPendingMinor ?? 0, currency)})
            </span>
            <span className="text-rose-700">
              Failed Refunds: {summary?.refundFailedCount ?? 0} (
              {formatMinorCurrency(summary?.refundFailedMinor ?? 0, currency)})
            </span>
          </div>
        </div>
      </section>

      {/* Event-wise Revenue */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900">Event-wise Revenue</h2>
        {eventRows.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">No events found for the selected filter.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2 pr-4">Event</th>
                  <th className="py-2 pr-4">Tickets Sold</th>
                  <th className="py-2 pr-4">Paid Txns</th>
                  <th className="py-2 pr-4">Gross Revenue</th>
                  <th className="py-2 pr-4">Refunded</th>
                  <th className="py-2 pr-4">Net Revenue</th>
                  <th className="py-2">Pending / Failed Refunds</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {eventRows.map((evt) => (
                  <tr key={evt.eventId}>
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-slate-900">{evt.title}</div>
                      <div className="text-xs text-slate-500">
                        {evt.category} · {evt.venueName ?? 'Venue'} ({evt.venueCity ?? 'City'}) ·{' '}
                        {new Date(evt.startsAt).toLocaleDateString()} · {evt.status}
                      </div>
                    </td>
                    <td className="py-3 pr-4 font-medium text-slate-800">{evt.ticketsSold}</td>
                    <td className="py-3 pr-4 text-slate-700">{evt.successfulPaymentsCount}</td>
                    <td className="py-3 pr-4 font-medium text-slate-900">
                      {formatMinorCurrency(evt.grossRevenueMinor, evt.currency)}
                    </td>
                    <td className="py-3 pr-4 text-rose-700">
                      {formatMinorCurrency(evt.totalRefundedMinor, evt.currency)}
                    </td>
                    <td className="py-3 pr-4 font-bold text-emerald-700">
                      {formatMinorCurrency(evt.netRevenueMinor, evt.currency)}
                    </td>
                    <td className="py-3 text-xs text-slate-600">
                      {evt.refundPendingCount} pending / {evt.refundFailedCount} failed
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Payment & Refund Records */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('payments');
                setStatusFilter('');
                setPage(1);
              }}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
                activeTab === 'payments'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Payment Records
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('refunds');
                setStatusFilter('');
                setPage(1);
              }}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
                activeTab === 'refunds'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Refund Records
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setAppliedSearch(searchInput.trim());
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search txn ID, customer, event..."
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
            />
            <select
              aria-label="Filter by payment status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as PaymentStatus | '');
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="">All statuses</option>
              {activeTab === 'payments' ? (
                <>
                  <option value={PaymentStatus.SUCCEEDED}>SUCCEEDED</option>
                  <option value={PaymentStatus.PENDING}>PENDING</option>
                  <option value={PaymentStatus.PROCESSING}>PROCESSING</option>
                  <option value={PaymentStatus.FAILED}>FAILED</option>
                  <option value={PaymentStatus.REFUND_PENDING}>REFUND_PENDING</option>
                  <option value={PaymentStatus.REFUNDED}>REFUNDED</option>
                  <option value={PaymentStatus.REFUND_FAILED}>REFUND_FAILED</option>
                </>
              ) : (
                <>
                  <option value={PaymentStatus.REFUNDED}>REFUNDED</option>
                  <option value={PaymentStatus.REFUND_PENDING}>REFUND_PENDING</option>
                  <option value={PaymentStatus.REFUND_FAILED}>REFUND_FAILED</option>
                </>
              )}
            </select>
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Apply
            </button>
          </form>
        </div>

        {recordsQuery.isLoading ? (
          <p className="mt-4 text-sm text-slate-500">Loading records...</p>
        ) : records.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">
            No {activeTab === 'refunds' ? 'refund' : 'payment'} records found for your events.
          </p>
        ) : activeTab === 'payments' ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 uppercase text-slate-500">
                  <th className="py-2 pr-3">Transaction ID</th>
                  <th className="py-2 pr-3">Booking ID</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Event</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Method</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map((rec) => (
                  <tr key={rec.id}>
                    <td className="py-2.5 pr-3 font-mono text-slate-800">
                      {rec.providerPaymentId ?? rec.providerOrderId}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-600">
                      {rec.bookingId.slice(0, 8)}…
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-900">{rec.customerName}</div>
                      <div className="text-slate-500">{rec.customerEmail}</div>
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-slate-800">{rec.eventTitle}</td>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">
                      {formatMinorCurrency(rec.amountMinor, rec.currency)}
                    </td>
                    <td className="py-2.5 pr-3 uppercase text-slate-600">{rec.provider}</td>
                    <td className="py-2.5 pr-3 text-slate-600">
                      {new Date(rec.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5">
                      <span
                        className={`inline-block rounded-full border px-2 py-0.5 font-semibold ${getPaymentStatusBadgeClass(rec.status)}`}
                      >
                        {rec.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 uppercase text-slate-500">
                  <th className="py-2 pr-3">Booking / Customer</th>
                  <th className="py-2 pr-3">Event</th>
                  <th className="py-2 pr-3">Refund Amount</th>
                  <th className="py-2 pr-3">Refund Status</th>
                  <th className="py-2 pr-3">Refund Date</th>
                  <th className="py-2">Reference / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map((rec) => (
                  <tr key={rec.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-900">{rec.customerName}</div>
                      <div className="font-mono text-slate-500">
                        {rec.customerEmail} · {rec.bookingId.slice(0, 8)}…
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-slate-800">{rec.eventTitle}</td>
                    <td className="py-2.5 pr-3 font-semibold text-rose-700">
                      {formatMinorCurrency(
                        rec.refundedMinor > 0 ? rec.refundedMinor : rec.amountMinor,
                        rec.currency,
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-block rounded-full border px-2 py-0.5 font-semibold ${getPaymentStatusBadgeClass(rec.status)}`}
                      >
                        {rec.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600">
                      {rec.refundedAt
                        ? new Date(rec.refundedAt).toLocaleString()
                        : new Date(rec.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 text-slate-600">
                      {rec.providerRefundId ? `Ref: ${rec.providerRefundId}` : 'Pending ref'}
                      {rec.refundReason ? ` · ${rec.refundReason}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {meta && meta.totalPages > 1 && (
          <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4 text-xs text-slate-600">
            <span>
              Page {meta.page} of {meta.totalPages} ({meta.totalItems} records)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={meta.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold disabled:opacity-50"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={meta.page >= meta.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
