'use client';

import { UserRole } from '@eventx/shared-types';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AdminManagementTabs } from '@/components/admin/admin-management-tabs';
import { AnalyticsOverviewSection } from '@/components/admin/analytics-overview-section';
import { fetchAdminEvents } from '@/lib/admin-api';
import {
  fetchAnalyticsOverview,
  fetchAnalyticsTrends,
  fetchEventPerformance,
} from '@/lib/analytics-api';
import { ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/providers/auth-provider';

function toUtcDateInput(daysAgo: number): string {
  const d = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export default function AdminDashboardPage() {
  const router = useRouter();
  const { user, status, isAuthenticated } = useAuth();
  const isAdmin = isAuthenticated && user?.role === UserRole.ADMIN;

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedEventId, setSelectedEventId] = useState('');
  const [perfPage, setPerfPage] = useState(1);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  const invalidDateRange = Boolean(fromDate && toDate && fromDate > toDate);

  const eventOptionsQuery = useQuery({
    queryKey: ['admin-event-filter-options'],
    queryFn: () => fetchAdminEvents({ limit: 50 }),
    enabled: isAdmin,
  });

  const overviewQuery = useQuery({
    queryKey: ['admin-analytics-overview', fromDate, toDate, selectedEventId],
    queryFn: () =>
      fetchAnalyticsOverview({
        from: fromDate || undefined,
        to: toDate || undefined,
        eventId: selectedEventId || undefined,
      }),
    enabled: isAdmin && !invalidDateRange,
  });

  const trendsQuery = useQuery({
    queryKey: ['admin-analytics-trends', fromDate, toDate, selectedEventId],
    queryFn: () =>
      fetchAnalyticsTrends({
        from: fromDate || undefined,
        to: toDate || undefined,
        eventId: selectedEventId || undefined,
      }),
    enabled: isAdmin && !invalidDateRange,
  });

  const performanceQuery = useQuery({
    queryKey: ['admin-analytics-events', fromDate, toDate, selectedEventId, perfPage],
    queryFn: () =>
      fetchEventPerformance({
        from: fromDate || undefined,
        to: toDate || undefined,
        eventId: selectedEventId || undefined,
        page: perfPage,
        limit: 10,
      }),
    enabled: isAdmin && !invalidDateRange,
  });

  if (status === 'loading') {
    return (
      <main className="mx-auto max-w-6xl px-6 py-12">
        <div className="h-44 animate-pulse rounded-xl border border-slate-200 bg-slate-100" />
      </main>
    );
  }

  if (!isAuthenticated || !user) {
    return null;
  }

  if (!isAdmin) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-12">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6">
          <h1 className="text-xl font-bold text-amber-900">Administrator Access Required</h1>
          <p className="mt-2 text-sm text-amber-800">
            Your account ({user.role}) does not have permission to view platform analytics or
            administrative controls.
          </p>
        </div>
      </main>
    );
  }

  const analyticsLoading =
    overviewQuery.isLoading || trendsQuery.isLoading || performanceQuery.isLoading;

  const analyticsError = invalidDateRange
    ? '`From` date must be on or before `To` date.'
    : overviewQuery.isError
      ? overviewQuery.error instanceof ApiClientError
        ? overviewQuery.error.message
        : 'Failed to load analytics overview.'
      : trendsQuery.isError
        ? 'Failed to load booking trends.'
        : performanceQuery.isError
          ? 'Failed to load event performance.'
          : null;

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-6 py-10">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            Admin Dashboard & Analytics
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Monitor platform revenue, booking trends, event occupancy, and moderate users and
            events.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setFromDate(toUtcDateInput(6));
              setToDate(toUtcDateInput(0));
              setPerfPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Last 7 days
          </button>
          <button
            type="button"
            onClick={() => {
              setFromDate(toUtcDateInput(29));
              setToDate(toUtcDateInput(0));
              setPerfPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Last 30 days
          </button>
          <button
            type="button"
            onClick={() => {
              setFromDate('');
              setToDate('');
              setSelectedEventId('');
              setPerfPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Reset filters
          </button>
        </div>
      </header>

      {feedback && (
        <div
          className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <AdminManagementTabs
        currentAdminId={user.id}
        selectedEventId={selectedEventId}
        fromDate={fromDate}
        toDate={toDate}
        onFeedback={setFeedback}
      />

      {/* Analytics Filter Bar */}
      <section
        aria-label="Analytics filters"
        className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3"
      >
        <label className="block text-xs font-medium text-slate-700">
          From (UTC Date)
          <input
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPerfPage(1);
            }}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
          />
        </label>

        <label className="block text-xs font-medium text-slate-700">
          To (UTC Date)
          <input
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPerfPage(1);
            }}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
          />
        </label>

        <label className="block text-xs font-medium text-slate-700">
          Filter by Event
          <select
            aria-label="Filter analytics by event"
            value={selectedEventId}
            onChange={(e) => {
              setSelectedEventId(e.target.value);
              setPerfPage(1);
            }}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
          >
            <option value="">All platform events</option>
            {(eventOptionsQuery.data?.events ?? []).map((evt) => (
              <option key={evt.id} value={evt.id}>
                {evt.title} ({evt.status})
              </option>
            ))}
          </select>
        </label>
      </section>

      <AnalyticsOverviewSection
        overview={overviewQuery.data}
        trends={trendsQuery.data?.points}
        eventPerformance={performanceQuery.data?.performance.items}
        performanceMeta={performanceQuery.data?.meta}
        isLoading={analyticsLoading}
        errorMessage={analyticsError}
        perfPage={perfPage}
        onPerfPageChange={setPerfPage}
      />
    </main>
  );
}
