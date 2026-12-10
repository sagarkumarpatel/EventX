'use client';

import { EventStatus, type EventDto, type PricingTierInputDto } from '@eventx/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { SeatAvailabilityGrid } from './seat-availability-grid';
import { ApiClientError } from '@/lib/api-client';
import { publishEvent } from '@/lib/events-api';
import {
  fetchEventPricing,
  formatMinorCurrency,
  pricingTierFormItemSchema,
  setEventPricing,
  setEventPricingFormSchema,
} from '@/lib/inventory-api';
import { fetchVenueById } from '@/lib/venues-api';

export interface OrganizerInventoryPanelProps {
  event: EventDto;
  onFeedback: (feedback: { type: 'ok' | 'err'; text: string }) => void;
}

interface EditableTierRow {
  seatCategory: string;
  priceMinor: string;
  currency: string;
}

export function OrganizerInventoryPanel({ event, onFeedback }: OrganizerInventoryPanelProps) {
  const queryClient = useQueryClient();
  const [tierRows, setTierRows] = useState<EditableTierRow[]>([]);
  const [tierValidationError, setTierValidationError] = useState<string | null>(null);
  const [seededForEventId, setSeededForEventId] = useState<string>('');

  const pricingQuery = useQuery({
    queryKey: ['event-pricing', event.id],
    queryFn: () => fetchEventPricing(event.id),
  });

  const venueQuery = useQuery({
    queryKey: ['venue-detail', event.venueId],
    queryFn: () => fetchVenueById(event.venueId),
    enabled: event.status === EventStatus.DRAFT,
  });

  const venueCategories = useMemo(() => {
    const seats = venueQuery.data?.seats ?? [];
    const unique = new Set<string>();
    for (const s of seats) {
      unique.add(s.seatCategory.trim().toUpperCase());
    }
    return Array.from(unique).sort();
  }, [venueQuery.data]);

  useEffect(() => {
    if (seededForEventId === event.id) {
      return;
    }
    if (!pricingQuery.data) {
      return;
    }
    if (pricingQuery.data.length > 0) {
      setTierRows(
        pricingQuery.data.map((t) => ({
          seatCategory: t.seatCategory,
          priceMinor: String(t.priceMinor),
          currency: t.currency,
        })),
      );
      setSeededForEventId(event.id);
      return;
    }

    if (event.status !== EventStatus.DRAFT || venueQuery.isSuccess) {
      const defaults =
        venueCategories.length > 0
          ? venueCategories.map((cat) => ({
              seatCategory: cat,
              priceMinor: cat === 'VIP' ? '15000' : '5000',
              currency: 'USD',
            }))
          : [{ seatCategory: 'STANDARD', priceMinor: '5000', currency: 'USD' }];
      setTierRows(defaults);
      setSeededForEventId(event.id);
    }
  }, [
    event.id,
    event.status,
    pricingQuery.data,
    seededForEventId,
    venueCategories,
    venueQuery.isSuccess,
  ]);

  const savePricingMutation = useMutation({
    mutationFn: (tiers: PricingTierInputDto[]) => setEventPricing(event.id, tiers),
    onSuccess: (saved) => {
      setTierValidationError(null);
      setTierRows(
        saved.map((t) => ({
          seatCategory: t.seatCategory,
          priceMinor: String(t.priceMinor),
          currency: t.currency,
        })),
      );
      onFeedback({
        type: 'ok',
        text: `Saved ${saved.length} pricing tier(s) for "${event.title}".`,
      });
      void queryClient.invalidateQueries({ queryKey: ['event-pricing', event.id] });
    },
    onError: (err) => {
      onFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to save pricing tiers.',
      });
    },
  });

  const publishWithTiersMutation = useMutation({
    mutationFn: async () => {
      const parsed = validateTierRows();
      if (!parsed) {
        throw new Error('Fix pricing tier validation errors before publishing.');
      }
      return publishEvent(event.id, { tiers: parsed });
    },
    onSuccess: (published) => {
      onFeedback({
        type: 'ok',
        text: `Published "${published.title}" and initialized event seat inventory.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['organizer-events'] });
      void queryClient.invalidateQueries({ queryKey: ['public-events'] });
      void queryClient.invalidateQueries({ queryKey: ['event-seats', event.id] });
      void queryClient.invalidateQueries({ queryKey: ['event-pricing', event.id] });
    },
    onError: (err) => {
      onFeedback({
        type: 'err',
        text:
          err instanceof ApiClientError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Failed to publish event.',
      });
    },
  });

  function validateTierRows(): PricingTierInputDto[] | null {
    const candidate = tierRows.map((row) => ({
      seatCategory: row.seatCategory,
      priceMinor: row.priceMinor,
      currency: row.currency,
    }));
    const result = setEventPricingFormSchema.safeParse({ tiers: candidate });
    if (!result.success) {
      const firstIssue = result.error.issues[0];
      setTierValidationError(firstIssue?.message ?? 'Invalid pricing tier values.');
      return null;
    }

    const seen = new Set<string>();
    for (const tier of result.data.tiers) {
      const key = tier.seatCategory.toUpperCase();
      if (seen.has(key)) {
        setTierValidationError(`Duplicate seat category "${tier.seatCategory}".`);
        return null;
      }
      seen.add(key);
    }

    setTierValidationError(null);
    return result.data.tiers;
  }

  function handleSavePricing(): void {
    const validTiers = validateTierRows();
    if (!validTiers) {
      return;
    }
    savePricingMutation.mutate(validTiers);
  }

  function updateRow(index: number, patch: Partial<EditableTierRow>): void {
    setTierValidationError(null);
    setTierRows((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  }

  return (
    <div className="mt-4 space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">
            Pricing Tiers &amp; Seat Inventory — {event.title}
          </h4>
          <p className="text-xs text-slate-500">
            {event.status === EventStatus.DRAFT
              ? 'Configure pricing per venue seat category before publishing. Prices are stored in minor currency units (e.g., 7500 = $75.00 USD).'
              : 'Published event pricing tiers are locked; use the seat map below to block or unblock seats.'}
          </p>
        </div>
      </div>

      {pricingQuery.isLoading ? (
        <p className="text-xs text-slate-500">Loading pricing tiers...</p>
      ) : event.status === EventStatus.DRAFT ? (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
          {venueCategories.length > 0 && (
            <div className="text-xs text-slate-600">
              Detected venue seat categories:{' '}
              <span className="font-semibold text-slate-800">{venueCategories.join(', ')}</span>
            </div>
          )}

          <div className="space-y-2">
            {tierRows.map((row, idx) => {
              const previewParsed = pricingTierFormItemSchema.safeParse(row);
              const previewText = previewParsed.success
                ? formatMinorCurrency(previewParsed.data.priceMinor, previewParsed.data.currency)
                : 'Invalid amount';

              return (
                <div key={idx} className="grid items-center gap-2 sm:grid-cols-12">
                  <input
                    type="text"
                    placeholder="Category (e.g. VIP)"
                    value={row.seatCategory}
                    onChange={(e) => updateRow(idx, { seatCategory: e.target.value })}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs sm:col-span-4"
                  />
                  <input
                    type="number"
                    min={1}
                    step={1}
                    placeholder="Price (minor units)"
                    value={row.priceMinor}
                    onChange={(e) => updateRow(idx, { priceMinor: e.target.value })}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs sm:col-span-3"
                  />
                  <input
                    type="text"
                    maxLength={3}
                    placeholder="USD"
                    value={row.currency}
                    onChange={(e) => updateRow(idx, { currency: e.target.value.toUpperCase() })}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs uppercase sm:col-span-2"
                  />
                  <span className="text-xs font-medium text-slate-600 sm:col-span-2">
                    {previewText}
                  </span>
                  {tierRows.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setTierRows((prev) => prev.filter((_, rowIndex) => rowIndex !== idx))
                      }
                      className="text-xs font-semibold text-rose-600 hover:text-rose-700 sm:col-span-1"
                    >
                      Remove
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {tierValidationError && (
            <p className="text-xs font-medium text-rose-600">{tierValidationError}</p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() =>
                setTierRows((prev) => [
                  ...prev,
                  { seatCategory: '', priceMinor: '5000', currency: 'USD' },
                ])
              }
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              + Add tier
            </button>

            <button
              type="button"
              disabled={savePricingMutation.isPending}
              onClick={handleSavePricing}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {savePricingMutation.isPending ? 'Saving...' : 'Save pricing tiers'}
            </button>

            <button
              type="button"
              disabled={publishWithTiersMutation.isPending}
              onClick={() => publishWithTiersMutation.mutate()}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {publishWithTiersMutation.isPending
                ? 'Publishing...'
                : 'Publish event with these tiers'}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {(pricingQuery.data ?? []).map((tier) => (
            <span
              key={tier.id}
              className="rounded-full border border-indigo-200 bg-white px-3 py-1 text-xs font-semibold text-indigo-800"
            >
              {tier.seatCategory}: {formatMinorCurrency(tier.priceMinor, tier.currency)}
            </span>
          ))}
        </div>
      )}

      {event.status === EventStatus.PUBLISHED && (
        <SeatAvailabilityGrid eventId={event.id} mode="organizer" skipAuthRefresh={false} />
      )}

      {event.status === EventStatus.CANCELLED && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
          This event has been cancelled; inventory modifications are disabled.
        </div>
      )}
    </div>
  );
}
