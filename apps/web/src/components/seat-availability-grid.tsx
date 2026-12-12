'use client';

import { SeatStatus, type EventSeatDto } from '@eventx/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ApiClientError } from '@/lib/api-client';
import { MAX_SEATS_PER_BOOKING, createBooking, generateIdempotencyKey } from '@/lib/bookings-api';
import {
  computeSelectionSummary,
  extractDistinctSections,
  fetchEventSeats,
  formatMinorCurrency,
  groupSeatsBySectionAndRow,
  updateEventSeatStatus,
} from '@/lib/inventory-api';
import { useAuth } from '@/providers/auth-provider';

export interface SeatAvailabilityGridProps {
  eventId: string;
  mode?: 'customer' | 'organizer';
  skipAuthRefresh?: boolean;
}

const SEAT_STATUS_STYLES: Record<SeatStatus, string> = {
  [SeatStatus.AVAILABLE]:
    'border-emerald-300 bg-emerald-50 text-emerald-900 hover:border-emerald-500 hover:bg-emerald-100',
  [SeatStatus.HELD]: 'border-amber-300 bg-amber-50 text-amber-800 opacity-75 cursor-not-allowed',
  [SeatStatus.BOOKED]: 'border-slate-300 bg-slate-200 text-slate-500 opacity-75 cursor-not-allowed',
  [SeatStatus.BLOCKED]: 'border-rose-300 bg-rose-50 text-rose-800',
};

function isSeatInteractive(seat: EventSeatDto, mode: 'customer' | 'organizer'): boolean {
  if (mode === 'organizer') {
    return seat.status === SeatStatus.AVAILABLE || seat.status === SeatStatus.BLOCKED;
  }
  return seat.status === SeatStatus.AVAILABLE;
}

export function SeatAvailabilityGrid({
  eventId,
  mode = 'customer',
  skipAuthRefresh = mode === 'customer',
}: SeatAvailabilityGridProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isAuthenticated } = useAuth();
  const [sectionFilter, setSectionFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<SeatStatus | ''>('');
  const [knownSections, setKnownSections] = useState<string[]>([]);
  const [selectedSeatIds, setSelectedSeatIds] = useState<Set<string>>(() => new Set());
  const [attemptIdempotencyKey, setAttemptIdempotencyKey] = useState<string>(() =>
    generateIdempotencyKey(),
  );
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const seatsQuery = useQuery({
    queryKey: ['event-seats', eventId, mode, sectionFilter, statusFilter],
    queryFn: () =>
      fetchEventSeats(eventId, {
        section: sectionFilter || undefined,
        status: statusFilter || undefined,
        skipAuthRefresh,
      }),
    enabled: eventId.length > 0,
  });

  useEffect(() => {
    setSelectedSeatIds(new Set());
    setAttemptIdempotencyKey(generateIdempotencyKey());
    setKnownSections([]);
    setSectionFilter('');
    setStatusFilter('');
    setActionFeedback(null);
  }, [eventId]);

  useEffect(() => {
    if (seatsQuery.data && !sectionFilter && !statusFilter) {
      setKnownSections(extractDistinctSections(seatsQuery.data.seats));
    }
  }, [seatsQuery.data, sectionFilter, statusFilter]);

  const reserveMutation = useMutation({
    mutationFn: () =>
      createBooking(
        {
          eventId,
          seatIds: Array.from(selectedSeatIds),
        },
        attemptIdempotencyKey,
      ),
    onSuccess: (booking) => {
      setSelectedSeatIds(new Set());
      setAttemptIdempotencyKey(generateIdempotencyKey());
      void queryClient.invalidateQueries({ queryKey: ['event-seats', eventId] });
      void queryClient.invalidateQueries({ queryKey: ['my-bookings'] });
      router.push(`/bookings/${booking.id}`);
    },
    onError: (err) => {
      setActionFeedback({
        type: 'err',
        text:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to reserve selected seats. Please try again.',
      });
      void queryClient.invalidateQueries({ queryKey: ['event-seats', eventId] });
    },
  });

  const statusMutation = useMutation({
    mutationFn: (targetStatus: SeatStatus.AVAILABLE | SeatStatus.BLOCKED) =>
      updateEventSeatStatus(eventId, {
        seatIds: Array.from(selectedSeatIds),
        status: targetStatus,
      }),
    onSuccess: (updatedSeats, targetStatus) => {
      setSelectedSeatIds(new Set());
      setActionFeedback({
        type: 'ok',
        text: `Updated ${updatedSeats.length} seat(s) to ${targetStatus}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['event-seats', eventId] });
    },
    onError: (err) => {
      setActionFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to update seat status.',
      });
    },
  });

  const seats = useMemo(() => seatsQuery.data?.seats ?? [], [seatsQuery.data]);
  const groupedSections = useMemo(() => groupSeatsBySectionAndRow(seats), [seats]);
  const selectionSummary = useMemo(
    () => computeSelectionSummary(seats, selectedSeatIds),
    [seats, selectedSeatIds],
  );
  const selectedSeatObjects = useMemo(
    () => seats.filter((s) => selectedSeatIds.has(s.id)),
    [seats, selectedSeatIds],
  );

  function toggleSeat(seat: EventSeatDto): void {
    if (!isSeatInteractive(seat, mode)) {
      return;
    }
    if (
      mode === 'customer' &&
      !selectedSeatIds.has(seat.id) &&
      selectedSeatIds.size >= MAX_SEATS_PER_BOOKING
    ) {
      setActionFeedback({
        type: 'err',
        text: `You can select up to ${MAX_SEATS_PER_BOOKING} seats per reservation.`,
      });
      return;
    }
    setActionFeedback(null);
    setAttemptIdempotencyKey(generateIdempotencyKey());
    setSelectedSeatIds((prev) => {
      const next = new Set(prev);
      if (next.has(seat.id)) {
        next.delete(seat.id);
      } else {
        next.add(seat.id);
      }
      return next;
    });
  }

  if (seatsQuery.isLoading) {
    return (
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-6">
        <div className="h-5 w-48 animate-pulse rounded bg-slate-200" />
        <div className="grid grid-cols-6 gap-2">
          {Array.from({ length: 12 }).map((_, idx) => (
            <div key={idx} className="h-12 animate-pulse rounded-lg bg-slate-100" />
          ))}
        </div>
      </div>
    );
  }

  if (seatsQuery.isError) {
    const errMsg =
      seatsQuery.error instanceof ApiClientError
        ? seatsQuery.error.message
        : 'Unable to load seat inventory.';
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
        {errMsg}
      </div>
    );
  }

  const data = seatsQuery.data;
  if (!data) {
    return null;
  }

  const sectionOptions =
    knownSections.length > 0 ? knownSections : extractDistinctSections(data.seats);

  return (
    <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-lg font-semibold text-slate-900">
            {mode === 'organizer' ? 'Live Event Seat Controls' : 'Seat Availability & Pricing'}
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            {mode === 'organizer'
              ? 'Select AVAILABLE or BLOCKED seats below to block/unblock inventory. HELD and BOOKED seats are locked.'
              : 'Prices are authoritative from the backend. Select available seats to preview your total.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void seatsQuery.refetch()}
          disabled={seatsQuery.isFetching}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          {seatsQuery.isFetching ? 'Refreshing...' : 'Refresh seats'}
        </button>
      </div>

      {/* Summary metrics */}
      <div
        className={`grid grid-cols-2 gap-2 text-center text-xs ${
          mode === 'customer' ? 'sm:grid-cols-4' : 'sm:grid-cols-5'
        }`}
      >
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
          <div className="text-slate-500">Total</div>
          <div className="mt-0.5 text-base font-bold text-slate-900">{data.summary.total}</div>
        </div>
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
          <div className="text-emerald-700">Available</div>
          <div className="mt-0.5 text-base font-bold text-emerald-900">
            {data.summary.available}
          </div>
        </div>
        {mode !== 'customer' ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5">
            <div className="text-amber-700">Held</div>
            <div className="mt-0.5 text-base font-bold text-amber-900">{data.summary.held}</div>
          </div>
        ) : null}
        <div className="rounded-lg border border-slate-200 bg-slate-100 p-2.5">
          <div className="text-slate-600">Booked</div>
          <div className="mt-0.5 text-base font-bold text-slate-800">{data.summary.booked}</div>
        </div>
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5">
          <div className="text-rose-700">{mode === 'customer' ? 'Unavailable' : 'Blocked'}</div>
          <div className="mt-0.5 text-base font-bold text-rose-900">
            {mode === 'customer' ? data.summary.blocked + data.summary.held : data.summary.blocked}
          </div>
        </div>
      </div>

      {/* Pricing tiers & filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-slate-100 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Pricing tiers:</span>
          {data.pricingTiers.length === 0 ? (
            <span className="text-xs text-slate-500">Standard event pricing</span>
          ) : (
            data.pricingTiers.map((tier) => (
              <span
                key={tier.id}
                className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-800"
              >
                {tier.seatCategory}: {formatMinorCurrency(tier.priceMinor, tier.currency)}
              </span>
            ))
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by section"
            value={sectionFilter}
            onChange={(e) => {
              setSelectedSeatIds(new Set());
              setSectionFilter(e.target.value);
            }}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="">All sections</option>
            {sectionOptions.map((sec) => (
              <option key={sec} value={sec}>
                Section {sec}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setSelectedSeatIds(new Set());
              setStatusFilter(e.target.value as SeatStatus | '');
            }}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="">All statuses</option>
            <option value={SeatStatus.AVAILABLE}>Available</option>
            {mode !== 'customer' ? <option value={SeatStatus.HELD}>Held</option> : null}
            <option value={SeatStatus.BOOKED}>Booked</option>
            <option value={SeatStatus.BLOCKED}>
              {mode === 'customer' ? 'Unavailable' : 'Blocked'}
            </option>
          </select>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded border border-emerald-400 bg-emerald-100" />
          Available
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded border border-indigo-700 bg-indigo-600" />
          Selected
        </span>
        {mode !== 'customer' ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-amber-400 bg-amber-100" />
            Held
          </span>
        ) : null}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded border border-slate-400 bg-slate-200" />
          Booked
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded border border-rose-400 bg-rose-100" />
          {mode === 'customer' ? 'Unavailable' : 'Blocked'}
        </span>
      </div>

      {actionFeedback && (
        <div
          role="status"
          className={`rounded-lg border px-3 py-2 text-xs font-medium ${
            actionFeedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {actionFeedback.text}
        </div>
      )}

      {/* Stage banner & seating sections */}
      {data.summary.total === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
          No seat inventory has been initialized for this event yet.
        </div>
      ) : groupedSections.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
          No seats match the selected filters.
        </div>
      ) : (
        <div className="space-y-5">
          <div className="mx-auto max-w-md rounded-full border border-slate-200 bg-slate-100 py-1.5 text-center text-[11px] font-semibold uppercase tracking-widest text-slate-500">
            Stage / Main Performance Area
          </div>

          {groupedSections.map((group) => (
            <div key={group.section} className="space-y-3 rounded-lg border border-slate-200 p-4">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Section {group.section}
              </div>

              <div className="space-y-2">
                {group.rows.map((row) => (
                  <div key={row.rowLabel} className="flex flex-wrap items-center gap-2">
                    <span className="w-12 shrink-0 text-xs font-semibold text-slate-500">
                      Row {row.rowLabel}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {row.seats.map((seat) => {
                        const isSelected = selectedSeatIds.has(seat.id);
                        const interactive = isSeatInteractive(seat, mode);
                        const formattedPrice = formatMinorCurrency(seat.priceMinor, seat.currency);

                        const tileClasses = isSelected
                          ? 'border-indigo-700 bg-indigo-600 text-white shadow-sm'
                          : mode === 'organizer' && seat.status === SeatStatus.BLOCKED
                            ? 'border-rose-300 bg-rose-50 text-rose-800 hover:border-rose-500 hover:bg-rose-100'
                            : SEAT_STATUS_STYLES[seat.status];

                        const displayStatus =
                          mode === 'customer'
                            ? seat.status === SeatStatus.AVAILABLE
                              ? 'Available'
                              : seat.status === SeatStatus.BOOKED
                                ? 'Booked'
                                : 'Unavailable'
                            : seat.status;

                        return (
                          <button
                            key={seat.id}
                            type="button"
                            disabled={!interactive}
                            aria-pressed={isSelected}
                            aria-label={`Section ${seat.section} Row ${seat.rowLabel} Seat ${seat.seatNumber}, ${seat.seatCategory}, ${formattedPrice}, ${displayStatus}`}
                            title={`${seat.section}-${seat.rowLabel}-${seat.seatNumber} · ${seat.seatCategory} · ${formattedPrice} (${displayStatus})`}
                            onClick={() => toggleSeat(seat)}
                            className={`flex min-w-[3.25rem] flex-col items-center rounded-md border px-2 py-1 text-center transition ${tileClasses}`}
                          >
                            <span className="text-xs font-bold leading-tight">
                              {seat.seatNumber}
                            </span>
                            <span
                              className={`text-[10px] leading-tight ${
                                isSelected ? 'text-indigo-100' : 'opacity-80'
                              }`}
                            >
                              {mode === 'customer'
                                ? seat.status === SeatStatus.BOOKED
                                  ? 'Booked'
                                  : seat.status === SeatStatus.AVAILABLE
                                    ? formattedPrice
                                    : 'Unavailable'
                                : seat.status === SeatStatus.BOOKED
                                  ? 'Sold'
                                  : seat.status === SeatStatus.BLOCKED
                                    ? 'Blocked'
                                    : seat.status === SeatStatus.HELD
                                      ? 'Held'
                                      : formattedPrice}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Selection summary & actions */}
      {selectionSummary.count > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-indigo-200 bg-indigo-50/70 p-4">
          <div className="space-y-1">
            <div className="text-sm font-semibold text-indigo-950">
              {selectionSummary.count} seat(s) selected
              {mode === 'customer' && selectionSummary.currency && !selectionSummary.mixedCurrency
                ? ` · Subtotal: ${formatMinorCurrency(
                    selectionSummary.totalMinor,
                    selectionSummary.currency,
                  )}`
                : ''}
            </div>
            <div className="text-xs text-indigo-800">
              {selectedSeatObjects
                .map((s) => `${s.section}-${s.rowLabel}-${s.seatNumber}`)
                .join(', ')}
            </div>
            {mode === 'customer' && (
              <p className="text-xs text-indigo-700">
                Reserving places a temporary backend hold while you complete checkout.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedSeatIds(new Set());
                setAttemptIdempotencyKey(generateIdempotencyKey());
              }}
              className="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-50"
            >
              Clear selection
            </button>

            {mode === 'customer' &&
              (isAuthenticated ? (
                <button
                  type="button"
                  disabled={reserveMutation.isPending || selectionSummary.mixedCurrency}
                  onClick={() => reserveMutation.mutate()}
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
                >
                  {reserveMutation.isPending ? 'Reserving seats...' : 'Reserve selected seats'}
                </button>
              ) : (
                <Link
                  href="/login"
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
                >
                  Sign in to reserve
                </Link>
              ))}

            {mode === 'organizer' && (
              <>
                <button
                  type="button"
                  disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate(SeatStatus.BLOCKED)}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                >
                  {statusMutation.isPending ? 'Updating...' : 'Block selected'}
                </button>
                <button
                  type="button"
                  disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate(SeatStatus.AVAILABLE)}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {statusMutation.isPending ? 'Updating...' : 'Make available'}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
