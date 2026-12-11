'use client';

import { PaymentStatus } from '@eventx/shared-types';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiClientError } from '@/lib/api-client';
import { formatMinorCurrency } from '@/lib/inventory-api';
import { fetchMyPayments, getPaymentStatusBadgeClass } from '@/lib/payments-api';
import { useAuth } from '@/providers/auth-provider';

export default function PaymentsHistoryPage() {
  const router = useRouter();
  const { status, isAuthenticated } = useAuth();
  const [statusFilter, setStatusFilter] = useState<PaymentStatus | ''>('');
  const [page, setPage] = useState<number>(1);

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  const paymentsQuery = useQuery({
    queryKey: ['my-payments', statusFilter, page],
    queryFn: () =>
      fetchMyPayments({
        status: statusFilter || undefined,
        page,
        limit: 10,
      }),
    enabled: isAuthenticated,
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

  const payments = paymentsQuery.data?.payments ?? [];
  const meta = paymentsQuery.data?.meta;

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Payment History</h1>
          <p className="mt-1 text-sm text-slate-600">
            Review payment attempts, verified settlements, failed charges, and auditable refunds.
          </p>
        </div>

        <select
          aria-label="Filter payments by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as PaymentStatus | '');
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
        >
          <option value="">All statuses</option>
          <option value={PaymentStatus.PENDING}>Pending</option>
          <option value={PaymentStatus.PROCESSING}>Processing</option>
          <option value={PaymentStatus.SUCCEEDED}>Succeeded</option>
          <option value={PaymentStatus.FAILED}>Failed</option>
          <option value={PaymentStatus.REFUNDED}>Refunded</option>
        </select>
      </header>

      {paymentsQuery.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 animate-pulse rounded-xl border border-slate-200 bg-slate-100"
            />
          ))}
        </div>
      ) : paymentsQuery.isError ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
          {paymentsQuery.error instanceof ApiClientError
            ? paymentsQuery.error.message
            : 'Failed to load payment history.'}
        </div>
      ) : payments.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <h2 className="text-lg font-semibold text-slate-900">No payments yet</h2>
          <p className="mt-1 text-sm text-slate-600">
            Reserve tickets for an event to initiate payment.
          </p>
          <Link
            href="/events"
            className="mt-4 inline-flex rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Browse events
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {payments.map((payment) => (
            <article
              key={payment.id}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">
                      {payment.booking?.event?.title ?? 'Event Payment'}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getPaymentStatusBadgeClass(payment.status)}`}
                    >
                      {payment.status}
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                      Attempt #{payment.attemptNumber} · {payment.provider}
                    </span>
                  </div>

                  <p className="font-mono text-xs text-slate-500">
                    Order: {payment.providerOrderId}
                    {payment.providerPaymentId ? ` · Charge: ${payment.providerPaymentId}` : ''}
                  </p>

                  {payment.failureReason && (
                    <p className="text-xs text-rose-600">Failure: {payment.failureReason}</p>
                  )}

                  {payment.status === PaymentStatus.REFUNDED && (
                    <p className="text-xs text-indigo-700">
                      Refunded {formatMinorCurrency(payment.refundedMinor, payment.currency)}
                      {payment.refundReason ? ` (${payment.refundReason})` : ''}
                    </p>
                  )}
                </div>

                <div className="text-right">
                  <div className="text-lg font-bold text-slate-900">
                    {formatMinorCurrency(payment.amountMinor, payment.currency)}
                  </div>
                  <div className="text-xs text-slate-400">
                    {new Date(payment.createdAt).toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                <span className="text-xs text-slate-500">
                  Booking status: <strong>{payment.booking?.status ?? 'N/A'}</strong>
                </span>
                <Link
                  href={`/bookings/${payment.bookingId}`}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Open booking
                </Link>
              </div>
            </article>
          ))}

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
