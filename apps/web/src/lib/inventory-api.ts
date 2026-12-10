import type {
  EventPricingTierDto,
  EventSeatDto,
  EventSeatsAvailabilityResponseDto,
  PricingTierInputDto,
  SeatStatus,
  UpdateEventSeatStatusRequestDto,
} from '@eventx/shared-types';
import { z } from 'zod';
import { apiFetch } from './api-client';

export const pricingTierFormItemSchema = z.object({
  seatCategory: z.string().trim().min(1, 'Category is required').max(60),
  priceMinor: z.coerce
    .number()
    .int('Price must be a whole number in minor currency units')
    .min(1, 'Price must be at least 1 minor unit')
    .max(100_000_000, 'Price is too large'),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'Use a 3-letter ISO currency code (e.g. USD, INR)'),
});

export const setEventPricingFormSchema = z.object({
  tiers: z
    .array(pricingTierFormItemSchema)
    .min(1, 'At least one pricing tier is required')
    .max(50, 'Cannot exceed 50 pricing tiers'),
});

export type PricingTierFormItem = z.infer<typeof pricingTierFormItemSchema>;
export type SetEventPricingFormValues = z.infer<typeof setEventPricingFormSchema>;

export interface GroupedSeatRow {
  rowLabel: string;
  seats: EventSeatDto[];
}

export interface GroupedSeatSection {
  section: string;
  rows: GroupedSeatRow[];
}

export interface SeatSelectionSummary {
  count: number;
  totalMinor: number;
  currency: string | null;
  mixedCurrency: boolean;
}

const naturalCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function buildSeatAvailabilityQueryString(filters?: {
  status?: SeatStatus;
  section?: string;
}): string {
  if (!filters) {
    return '';
  }
  const params = new URLSearchParams();
  if (filters.status) {
    params.set('status', filters.status);
  }
  if (filters.section?.trim()) {
    params.set('section', filters.section.trim());
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Formats integer minor currency units (e.g., 7500 -> "$75.00") without performing
 * floating-point arithmetic during aggregation or state tracking.
 */
export function formatMinorCurrency(amountMinor: number, currency: string): string {
  const code = currency.trim().toUpperCase() || 'USD';
  try {
    const formatter = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
    });
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    const divisor = 10 ** fractionDigits;
    return formatter.format(amountMinor / divisor);
  } catch {
    return `${code} ${(amountMinor / 100).toFixed(2)}`;
  }
}

export function extractDistinctSections(seats: EventSeatDto[]): string[] {
  const unique = new Set<string>();
  for (const seat of seats) {
    unique.add(seat.section);
  }
  return Array.from(unique).sort((a, b) => naturalCollator.compare(a, b));
}

export function groupSeatsBySectionAndRow(seats: EventSeatDto[]): GroupedSeatSection[] {
  const sectionMap = new Map<string, Map<string, EventSeatDto[]>>();

  for (const seat of seats) {
    let rowsMap = sectionMap.get(seat.section);
    if (!rowsMap) {
      rowsMap = new Map<string, EventSeatDto[]>();
      sectionMap.set(seat.section, rowsMap);
    }

    let rowSeats = rowsMap.get(seat.rowLabel);
    if (!rowSeats) {
      rowSeats = [];
      rowsMap.set(seat.rowLabel, rowSeats);
    }

    rowSeats.push(seat);
  }

  return Array.from(sectionMap.entries())
    .sort(([a], [b]) => naturalCollator.compare(a, b))
    .map(([section, rowsMap]) => ({
      section,
      rows: Array.from(rowsMap.entries())
        .sort(([a], [b]) => naturalCollator.compare(a, b))
        .map(([rowLabel, rowSeats]) => ({
          rowLabel,
          seats: [...rowSeats].sort((a, b) => naturalCollator.compare(a.seatNumber, b.seatNumber)),
        })),
    }));
}

export function computeSelectionSummary(
  seats: EventSeatDto[],
  selectedSeatIds: ReadonlySet<string> | readonly string[],
): SeatSelectionSummary {
  const selectedSet =
    selectedSeatIds instanceof Set ? selectedSeatIds : new Set<string>(selectedSeatIds);

  let count = 0;
  let totalMinor = 0;
  let currency: string | null = null;
  let mixedCurrency = false;

  for (const seat of seats) {
    if (!selectedSet.has(seat.id)) {
      continue;
    }
    count += 1;
    totalMinor += seat.priceMinor;
    if (currency === null) {
      currency = seat.currency;
    } else if (currency !== seat.currency) {
      mixedCurrency = true;
    }
  }

  return { count, totalMinor, currency, mixedCurrency };
}

export async function fetchEventPricing(
  eventId: string,
  options?: { skipAuthRefresh?: boolean },
): Promise<EventPricingTierDto[]> {
  const res = await apiFetch<EventPricingTierDto[]>(
    `/events/${encodeURIComponent(eventId)}/pricing`,
    { skipAuthRefresh: options?.skipAuthRefresh },
  );
  return res.data;
}

export async function setEventPricing(
  eventId: string,
  tiers: PricingTierInputDto[],
): Promise<EventPricingTierDto[]> {
  const res = await apiFetch<EventPricingTierDto[]>(
    `/events/${encodeURIComponent(eventId)}/pricing`,
    {
      method: 'PUT',
      body: JSON.stringify({ tiers }),
    },
  );
  return res.data;
}

export async function fetchEventSeats(
  eventId: string,
  filters?: { status?: SeatStatus; section?: string; skipAuthRefresh?: boolean },
): Promise<EventSeatsAvailabilityResponseDto> {
  const qs = buildSeatAvailabilityQueryString(filters);
  const res = await apiFetch<EventSeatsAvailabilityResponseDto>(
    `/events/${encodeURIComponent(eventId)}/seats${qs}`,
    { skipAuthRefresh: filters?.skipAuthRefresh },
  );
  return res.data;
}

export async function updateEventSeatStatus(
  eventId: string,
  input: UpdateEventSeatStatusRequestDto,
): Promise<EventSeatDto[]> {
  const res = await apiFetch<EventSeatDto[]>(
    `/events/${encodeURIComponent(eventId)}/seats/status`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
  return res.data;
}
