'use client';

import type {
  AnalyticsOverviewDto,
  BookingTrendPointDto,
  EventPerformanceItemDto,
  PaginationMeta,
} from '@eventx/shared-types';
import { formatMinorCurrency } from '@/lib/inventory-api';

interface AnalyticsOverviewSectionProps {
  overview?: AnalyticsOverviewDto;
  trends?: BookingTrendPointDto[];
  eventPerformance?: EventPerformanceItemDto[];
  performanceMeta?: PaginationMeta;
  isLoading: boolean;
  errorMessage: string | null;
  perfPage: number;
  onPerfPageChange: (page: number) => void;
}

export function AnalyticsOverviewSection({
  overview,
  trends = [],
  eventPerformance = [],
  performanceMeta,
  isLoading,
  errorMessage,
  perfPage,
  onPerfPageChange,
}: AnalyticsOverviewSectionProps) {
  if (isLoading) {
    return (
      <section className="space-y-4" aria-label="Platform analytics loading">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 animate-pulse rounded-xl border border-slate-200 bg-slate-100"
            />
          ))}
        </div>
        <div className="h-56 animate-pulse rounded-xl border border-slate-200 bg-slate-100" />
      </section>
    );
  }

  if (errorMessage) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
        {errorMessage}
      </div>
    );
  }

  if (!overview) {
    return null;
  }

  const primaryCurrency = overview.revenue.byCurrency[0]?.currency ?? 'USD';
  const maxTrendBookings = Math.max(1, ...trends.map((t) => t.totalBookings));

  return (
    <section className="space-y-6" aria-label="Platform analytics summary">
      {/* KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Net Revenue
          </p>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {formatMinorCurrency(overview.revenue.netRevenueMinor, primaryCurrency)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Gross {formatMinorCurrency(overview.revenue.grossRevenueMinor, primaryCurrency)} ·
            Refunded {formatMinorCurrency(overview.revenue.refundedMinor, primaryCurrency)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Bookings</p>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {overview.bookings.totalBookings}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {overview.bookings.confirmedBookings} confirmed · {overview.bookings.totalSeatsBooked}{' '}
            seats sold
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Events</p>
          <p className="mt-2 text-2xl font-bold text-slate-900">{overview.events.totalEvents}</p>
          <p className="mt-1 text-xs text-slate-500">
            {overview.events.byStatus.PUBLISHED} published · {overview.events.byStatus.DRAFT} draft
            · {overview.events.byStatus.CANCELLED} cancelled
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Platform Users
          </p>
          <p className="mt-2 text-2xl font-bold text-slate-900">{overview.users.totalUsers}</p>
          <p className="mt-1 text-xs text-slate-500">
            {overview.users.activeUsers} active · {overview.users.byRole.ORGANIZER} organizers ·{' '}
            {overview.users.byRole.ADMIN} admins
          </p>
        </div>
      </div>

      {/* Payment Breakdown & Daily Booking Trends */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">Payment Statistics</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Settlement breakdown across filtered bookings
          </p>
          <ul className="mt-4 space-y-2.5 text-sm">
            {overview.revenue.byStatus.map((entry) => (
              <li
                key={entry.status}
                className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2"
              >
                <span className="font-medium text-slate-700">{entry.status}</span>
                <span className="text-xs text-slate-600">
                  {entry.count} tx ·{' '}
                  <strong className="text-slate-900">
                    {formatMinorCurrency(entry.totalAmountMinor, primaryCurrency)}
                  </strong>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Daily Booking & Revenue Trend
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                UTC daily volume ({trends.length} active day{trends.length === 1 ? '' : 's'})
              </p>
            </div>
          </div>

          {trends.length === 0 ? (
            <div className="mt-6 rounded-lg border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500">
              No booking or payment activity matched the current date/event filter.
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              {trends.slice(-10).map((point) => {
                const widthPercent = Math.max(
                  6,
                  Math.round((point.totalBookings / maxTrendBookings) * 100),
                );
                return (
                  <div key={point.date} className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span className="font-mono font-medium text-slate-800">{point.date}</span>
                      <span>
                        {point.confirmedBookings}/{point.totalBookings} confirmed ·{' '}
                        <strong className="text-slate-900">
                          {formatMinorCurrency(point.netRevenueMinor, primaryCurrency)}
                        </strong>
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-indigo-600 transition-all"
                        style={{ width: `${widthPercent}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Event Performance Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Event Performance</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Seat occupancy and net revenue per event
            </p>
          </div>
          {performanceMeta && performanceMeta.totalPages > 1 && (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                disabled={perfPage <= 1}
                onClick={() => onPerfPageChange(perfPage - 1)}
                className="rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 disabled:opacity-40"
              >
                Prev
              </button>
              <span className="text-slate-600">
                Page {performanceMeta.page} of {performanceMeta.totalPages}
              </span>
              <button
                type="button"
                disabled={perfPage >= performanceMeta.totalPages}
                onClick={() => onPerfPageChange(perfPage + 1)}
                className="rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </div>

        {eventPerformance.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No events found for performance tracking.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead>
                <tr className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-4">Event</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Occupancy</th>
                  <th className="py-2 pr-4">Confirmed</th>
                  <th className="py-2 text-right">Net Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {eventPerformance.map((item) => {
                  const pct = Math.round(item.occupancyRate * 100);
                  const curr = item.currency ?? primaryCurrency;
                  return (
                    <tr key={item.eventId} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-4">
                        <div className="font-medium text-slate-900">{item.title}</div>
                        <div className="text-xs text-slate-500">
                          {item.category} · {new Date(item.startsAt).toLocaleDateString()}
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          {item.status}
                        </span>
                      </td>
                      <td className="py-3 pr-4">
                        <div className="text-xs font-medium text-slate-800">
                          {item.bookedSeats}/{item.totalSeats} ({pct}%)
                        </div>
                        <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-emerald-500"
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-700">
                        {item.confirmedBookings} confirmed · {item.cancelledBookings} cancelled
                      </td>
                      <td className="py-3 text-right font-semibold text-slate-900">
                        {formatMinorCurrency(item.netRevenueMinor, curr)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
