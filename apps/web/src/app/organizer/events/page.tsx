'use client';

import {
  EventCancellationRequestStatus,
  EventStatus,
  UserRole,
  type EventCancellationSummaryDto,
  type EventDto,
} from '@eventx/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { OrganizerInventoryPanel } from '@/components/organizer-inventory-panel';
import { ApiClientError } from '@/lib/api-client';
import {
  cancelEvent,
  fetchMyEvents,
  publishEvent,
  requestEventCancellation,
} from '@/lib/events-api';
import { useAuth } from '@/providers/auth-provider';

function formatApiError(err: unknown, fallback: string): string {
  if (!(err instanceof ApiClientError)) {
    return fallback;
  }
  if (err.details && err.details.length > 0) {
    const detailText = err.details
      .map((d) => (d.field ? `${d.field}: ${d.message}` : d.message))
      .join('; ');
    return `${err.message} (${detailText})`;
  }
  return err.message;
}

export default function OrganizerMyEventsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, status, isAuthenticated } = useAuth();
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<EventStatus | ''>('');
  const [page, setPage] = useState(1);
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [confirmCancelEvent, setConfirmCancelEvent] = useState<EventDto | null>(null);
  const [requestCancelEvent, setRequestCancelEvent] = useState<EventDto | null>(null);
  const [cancelRequestReason, setCancelRequestReason] = useState('');
  const [cancelSummaries, setCancelSummaries] = useState<
    Record<string, EventCancellationSummaryDto>
  >({});

  const canManage = isAuthenticated && user?.role === UserRole.ORGANIZER;

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  const eventsQuery = useQuery({
    queryKey: ['organizer-events', { q: appliedSearch, status: statusFilter, page }],
    queryFn: () =>
      fetchMyEvents({
        ...(appliedSearch ? { q: appliedSearch } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        page,
        limit: 10,
      }),
    enabled: canManage,
  });

  const publishMutation = useMutation({
    mutationFn: (id: string) => publishEvent(id),
    onSuccess: (published) => {
      setFeedback({ type: 'ok', text: `Event "${published.title}" is now PUBLISHED.` });
      void queryClient.invalidateQueries({ queryKey: ['organizer-events'] });
      void queryClient.invalidateQueries({ queryKey: ['public-events'] });
      void queryClient.invalidateQueries({ queryKey: ['event-seats', published.id] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to publish event.',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: cancelEvent,
    onSuccess: (cancelled) => {
      const summary = cancelled.cancellationSummary;
      if (summary) {
        setCancelSummaries((prev) => ({ ...prev, [cancelled.id]: summary }));
      }
      const summaryText = summary
        ? ` (${summary.refundedCount} refunded, ${summary.refundPendingCount} refund pending, ${summary.cancelledPendingCount} unpaid hold(s) released)`
        : '';
      setFeedback({
        type: 'ok',
        text: `Event "${cancelled.title}" was cancelled.${summaryText}`,
      });
      setConfirmCancelEvent(null);
      void queryClient.invalidateQueries({ queryKey: ['organizer-events'] });
      void queryClient.invalidateQueries({ queryKey: ['public-events'] });
    },
    onError: (err) => {
      setConfirmCancelEvent(null);
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to cancel event.',
      });
    },
  });

  const requestCancelMutation = useMutation({
    mutationFn: ({ eventId, reason }: { eventId: string; reason: string }) =>
      requestEventCancellation(eventId, reason),
    onSuccess: () => {
      setFeedback({
        type: 'ok',
        text: 'Cancellation request submitted for Admin approval.',
      });
      setRequestCancelEvent(null);
      setCancelRequestReason('');
      void queryClient.invalidateQueries({ queryKey: ['organizer-events'] });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text:
          err instanceof ApiClientError
            ? formatApiError(err, 'Failed to submit cancellation request.')
            : 'Failed to submit cancellation request.',
      });
    },
  });

  if (status === 'loading') {
    return (
      <main className="mx-auto max-w-5xl px-6 py-12">
        <p className="text-sm text-slate-600">Loading your events...</p>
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
            accounts can view and manage their events.
          </p>
        </div>
      </main>
    );
  }

  const events = eventsQuery.data?.events ?? [];
  const meta = eventsQuery.data?.meta;

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">My All Events</h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage pricing, seating availability, publishing, and cancellations for events you
            created.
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
            href="/organizer/revenue"
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Revenue
          </Link>
        </div>
      </header>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setAppliedSearch(searchInput.trim());
          }}
          className="flex flex-wrap items-center gap-3"
        >
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by title, category, venue, or city..."
            className="min-w-[220px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            aria-label="Filter by event status"
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value as EventStatus | '');
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
          >
            <option value="">All statuses</option>
            <option value={EventStatus.DRAFT}>DRAFT</option>
            <option value={EventStatus.PUBLISHED}>PUBLISHED</option>
            <option value={EventStatus.CANCELLED}>CANCELLED</option>
          </select>
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Search
          </button>
          {(appliedSearch || statusFilter) && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setAppliedSearch('');
                setStatusFilter('');
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Reset
            </button>
          )}
        </form>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">
            My Events ({meta?.totalItems ?? events.length})
          </h2>
        </div>

        {eventsQuery.isLoading ? (
          <p className="mt-4 text-sm text-slate-500">Loading your events...</p>
        ) : events.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">
            No matching events found.{' '}
            <Link href="/organizer" className="font-semibold text-indigo-600 hover:underline">
              Create an event
            </Link>
            .
          </p>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {events.map((evt) => {
              const isExpanded = expandedEventId === evt.id;
              return (
                <div key={evt.id} className="py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-start gap-4">
                      {evt.imageUrl ? (
                        <img
                          src={evt.imageUrl}
                          alt={evt.title}
                          className="h-16 w-24 shrink-0 rounded-lg border border-slate-200 object-cover"
                        />
                      ) : (
                        <div className="flex h-16 w-24 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-[11px] font-medium text-slate-500">
                          {evt.category}
                        </div>
                      )}

                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">{evt.title}</span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                            {evt.category}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              evt.status === EventStatus.PUBLISHED
                                ? 'bg-emerald-50 text-emerald-700'
                                : evt.status === EventStatus.CANCELLED
                                  ? 'bg-rose-50 text-rose-700'
                                  : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {evt.status}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {evt.venue?.name} ({evt.venue?.city}) ·{' '}
                          {new Date(evt.startsAt).toLocaleString()}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Confirmed paid bookings: {evt.confirmedPaidBookingsCount ?? 0}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedEventId((current) => (current === evt.id ? null : evt.id))
                        }
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {isExpanded ? 'Hide pricing & seats' : 'Pricing & seats'}
                      </button>

                      {evt.status === EventStatus.DRAFT && (
                        <button
                          type="button"
                          onClick={() => publishMutation.mutate(evt.id)}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          Publish
                        </button>
                      )}
                      {evt.status !== EventStatus.CANCELLED &&
                        ((evt.confirmedPaidBookingsCount ?? 0) > 0 ? (
                          <button
                            type="button"
                            disabled={
                              evt.latestCancellationRequest?.status ===
                              EventCancellationRequestStatus.PENDING
                            }
                            onClick={() => {
                              setCancelRequestReason('');
                              setRequestCancelEvent(evt);
                            }}
                            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                          >
                            {evt.latestCancellationRequest?.status ===
                            EventCancellationRequestStatus.PENDING
                              ? 'Cancellation Pending'
                              : 'Request Cancellation'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmCancelEvent(evt)}
                            className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            Cancel Event
                          </button>
                        ))}
                    </div>
                  </div>

                  {evt.latestCancellationRequest && evt.status !== EventStatus.CANCELLED && (
                    <p className="mt-2 text-xs text-amber-800">
                      Cancellation Request ({evt.latestCancellationRequest.status}):{' '}
                      {evt.latestCancellationRequest.reason}
                      {evt.latestCancellationRequest.adminNote
                        ? ` — Admin note: ${evt.latestCancellationRequest.adminNote}`
                        : ''}
                    </p>
                  )}

                  {evt.status === EventStatus.CANCELLED &&
                    (() => {
                      const summary = cancelSummaries[evt.id];
                      return (
                        <p className="mt-2 text-xs text-rose-700">
                          Cancelled — new bookings disabled &amp; hidden from public discovery.
                          {summary
                            ? ` Refunds: ${summary.refundedCount} refunded, ${summary.refundPendingCount} pending.`
                            : ' Customer bookings & refund records are preserved.'}
                        </p>
                      );
                    })()}

                  {isExpanded && <OrganizerInventoryPanel event={evt} onFeedback={setFeedback} />}
                </div>
              );
            })}
          </div>
        )}

        {meta && meta.totalPages > 1 && (
          <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4 text-xs text-slate-600">
            <span>
              Page {meta.page} of {meta.totalPages} ({meta.totalItems} events)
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

      {confirmCancelEvent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-event-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 id="cancel-event-dialog-title" className="text-lg font-bold text-slate-900">
              Cancel &ldquo;{confirmCancelEvent.title}&rdquo;?
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              This will mark the event as <strong>CANCELLED</strong>, disable all new ticket
              bookings, remove it from public listings, and automatically initiate refunds for all
              paid customer bookings. Customer booking and payment records will be preserved.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={cancelMutation.isPending}
                onClick={() => setConfirmCancelEvent(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Keep Event
              </button>
              <button
                type="button"
                disabled={cancelMutation.isPending}
                onClick={() => cancelMutation.mutate(confirmCancelEvent.id)}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {cancelMutation.isPending ? 'Cancelling & Refunding...' : 'Confirm Cancel Event'}
              </button>
            </div>
          </div>
        </div>
      )}

      {requestCancelEvent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="request-cancel-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 id="request-cancel-dialog-title" className="text-lg font-bold text-slate-900">
              Request Cancellation for &ldquo;{requestCancelEvent.title}&rdquo;
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              This event has <strong>{requestCancelEvent.confirmedPaidBookingsCount ?? 0}</strong>{' '}
              confirmed paid booking(s), so Admin approval is required before cancellation and
              customer refunds can proceed.
            </p>
            <textarea
              rows={3}
              value={cancelRequestReason}
              onChange={(e) => setCancelRequestReason(e.target.value)}
              placeholder="Explain why this event must be cancelled (at least 10 characters)..."
              className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={requestCancelMutation.isPending}
                onClick={() => setRequestCancelEvent(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                disabled={requestCancelMutation.isPending || cancelRequestReason.trim().length < 10}
                onClick={() =>
                  requestCancelMutation.mutate({
                    eventId: requestCancelEvent.id,
                    reason: cancelRequestReason.trim(),
                  })
                }
                className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {requestCancelMutation.isPending ? 'Submitting...' : 'Submit Cancellation Request'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
