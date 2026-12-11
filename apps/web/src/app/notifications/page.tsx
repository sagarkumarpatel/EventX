'use client';

import { NotificationStatus } from '@eventx/shared-types';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiClientError } from '@/lib/api-client';
import {
  fetchMyNotifications,
  formatNotificationEventType,
  getNotificationStatusBadgeClass,
} from '@/lib/notifications-api';
import { useAuth } from '@/providers/auth-provider';

export default function NotificationsInboxPage() {
  const router = useRouter();
  const { status, isAuthenticated } = useAuth();
  const [statusFilter, setStatusFilter] = useState<NotificationStatus | ''>('');
  const [page, setPage] = useState<number>(1);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  const notificationsQuery = useQuery({
    queryKey: ['my-notifications', statusFilter, page],
    queryFn: () =>
      fetchMyNotifications({
        status: statusFilter || undefined,
        page,
        limit: 10,
      }),
    enabled: isAuthenticated,
  });

  function toggleExpanded(id: string) {
    setExpandedIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  }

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

  const notifications = notificationsQuery.data?.notifications ?? [];
  const meta = notificationsQuery.data?.meta;

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Notifications</h1>
          <p className="mt-1 text-sm text-slate-600">
            Track asynchronous email receipts, booking confirmations, hold expirations, and refunds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void notificationsQuery.refetch()}
            disabled={notificationsQuery.isFetching}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            {notificationsQuery.isFetching ? 'Refreshing...' : 'Refresh'}
          </button>

          <select
            aria-label="Filter notifications by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as NotificationStatus | '');
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
          >
            <option value="">All statuses</option>
            <option value={NotificationStatus.SENT}>Sent</option>
            <option value={NotificationStatus.PENDING}>Pending</option>
            <option value={NotificationStatus.FAILED}>Failed</option>
          </select>
        </div>
      </header>

      {notificationsQuery.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 animate-pulse rounded-xl border border-slate-200 bg-slate-100"
            />
          ))}
        </div>
      ) : notificationsQuery.isError ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
          {notificationsQuery.error instanceof ApiClientError
            ? notificationsQuery.error.message
            : 'Failed to load notifications.'}
        </div>
      ) : notifications.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <h2 className="text-lg font-semibold text-slate-900">No notifications yet</h2>
          <p className="mt-1 text-sm text-slate-600">
            Notifications for ticket reservations, payments, and refunds will appear here once
            dispatched.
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
          {notifications.map((notification) => {
            const isExpanded = Boolean(expandedIds[notification.id]);
            return (
              <article
                key={notification.id}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{notification.subject}</span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getNotificationStatusBadgeClass(notification.status)}`}
                      >
                        {notification.status}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        {formatNotificationEventType(notification.eventType)}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        {notification.channel}
                        {notification.attemptCount > 1
                          ? ` · Attempt #${notification.attemptCount}`
                          : ''}
                      </span>
                    </div>

                    <p className="text-xs text-slate-500">To: {notification.recipientEmail}</p>

                    {notification.errorMessage && (
                      <p className="text-xs text-rose-600">
                        Delivery error: {notification.errorMessage}
                      </p>
                    )}
                  </div>

                  <div className="text-right">
                    <div className="text-xs text-slate-500">
                      {notification.sentAt
                        ? `Sent ${new Date(notification.sentAt).toLocaleString()}`
                        : `Queued ${new Date(notification.createdAt).toLocaleString()}`}
                    </div>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm whitespace-pre-line text-slate-700">
                    {notification.body}
                  </div>
                )}

                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                  <span className="font-mono text-xs text-slate-400">
                    Event ID: {notification.outboxEventId}
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleExpanded(notification.id)}
                    aria-expanded={isExpanded}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {isExpanded ? 'Hide message' : 'View message'}
                  </button>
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
