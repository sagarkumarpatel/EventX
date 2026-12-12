import type {
  ListPaymentsQueryDto,
  OrganizerPaymentRecordDto,
  OrganizerRevenueOverviewDto,
  PaginationMeta,
  PaymentDto,
  PaymentStatus,
  WebhookProcessingResultDto,
} from '@eventx/shared-types';
import { z } from 'zod';
import { apiFetch } from './api-client';

export const refundFormSchema = z.object({
  reason: z.string().trim().min(3, 'Please enter at least 3 characters').max(500),
});

export type RefundFormValues = z.infer<typeof refundFormSchema>;

export function buildPaymentsQueryString(query?: ListPaymentsQueryDto): string {
  if (!query) {
    return '';
  }
  const params = new URLSearchParams();
  if (query.status) {
    params.set('status', query.status);
  }
  if (query.bookingId?.trim()) {
    params.set('bookingId', query.bookingId.trim());
  }
  if (query.page !== undefined) {
    params.set('page', String(query.page));
  }
  if (query.limit !== undefined) {
    params.set('limit', String(query.limit));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function getPaymentStatusBadgeClass(status: PaymentStatus | string): string {
  switch (status) {
    case 'SUCCEEDED':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'REFUND_PENDING':
      return 'bg-orange-50 text-orange-800 border-orange-200';
    case 'PROCESSING':
    case 'PENDING':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'REFUND_FAILED':
    case 'FAILED':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'REFUNDED':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function findLatestAttemptForBooking(payments: PaymentDto[]): PaymentDto | null {
  if (payments.length === 0) {
    return null;
  }
  const sorted = [...payments].sort((a, b) => b.attemptNumber - a.attemptNumber);
  return sorted[0] ?? null;
}

export async function createPaymentOrder(
  bookingId: string,
  idempotencyKey: string,
): Promise<PaymentDto> {
  const res = await apiFetch<PaymentDto>('/payments/orders', {
    method: 'POST',
    headers: {
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({ bookingId }),
  });
  return res.data;
}

export async function fetchMyPayments(
  query?: ListPaymentsQueryDto,
): Promise<{ payments: PaymentDto[]; meta?: PaginationMeta }> {
  const qs = buildPaymentsQueryString(query);
  const res = await apiFetch<PaymentDto[]>(`/payments${qs}`);
  return { payments: res.data, meta: res.meta };
}

export async function fetchPaymentById(paymentId: string): Promise<PaymentDto> {
  const res = await apiFetch<PaymentDto>(`/payments/${encodeURIComponent(paymentId)}`);
  return res.data;
}

export async function verifyPaymentStatus(paymentId: string): Promise<{
  payment: PaymentDto;
  providerStatus: string;
  synchronized: boolean;
}> {
  const res = await apiFetch<{
    payment: PaymentDto;
    providerStatus: string;
    synchronized: boolean;
  }>(`/payments/${encodeURIComponent(paymentId)}/verify`);
  return res.data;
}

export async function simulateSandboxPayment(
  paymentId: string,
  outcome: 'SUCCEEDED' | 'FAILED',
  failureReason?: string,
): Promise<WebhookProcessingResultDto> {
  const res = await apiFetch<WebhookProcessingResultDto>(
    `/payments/${encodeURIComponent(paymentId)}/sandbox-complete`,
    {
      method: 'POST',
      body: JSON.stringify({
        outcome,
        ...(failureReason ? { failureReason } : {}),
      }),
    },
  );
  return res.data;
}

export async function refundPayment(paymentId: string, reason: string): Promise<PaymentDto> {
  const res = await apiFetch<PaymentDto>(`/payments/${encodeURIComponent(paymentId)}/refund`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
  return res.data;
}

export async function fetchOrganizerRevenueOverview(params?: {
  eventId?: string;
  from?: string;
  to?: string;
}): Promise<OrganizerRevenueOverviewDto> {
  const qs = new URLSearchParams();
  if (params?.eventId) qs.set('eventId', params.eventId);
  if (params?.from) qs.set('from', params.from);
  if (params?.to) qs.set('to', params.to);
  const query = qs.toString();
  const res = await apiFetch<OrganizerRevenueOverviewDto>(
    `/payments/organizer/overview${query ? `?${query}` : ''}`,
  );
  return res.data;
}

export async function fetchOrganizerPaymentRecords(params?: {
  eventId?: string;
  status?: PaymentStatus;
  refundOnly?: boolean;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}): Promise<{ records: OrganizerPaymentRecordDto[]; meta?: PaginationMeta }> {
  const qs = new URLSearchParams();
  if (params?.eventId) qs.set('eventId', params.eventId);
  if (params?.status) qs.set('status', params.status);
  if (params?.refundOnly !== undefined) qs.set('refundOnly', String(params.refundOnly));
  if (params?.search?.trim()) qs.set('search', params.search.trim());
  if (params?.from) qs.set('from', params.from);
  if (params?.to) qs.set('to', params.to);
  if (params?.page !== undefined) qs.set('page', String(params.page));
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));
  const query = qs.toString();
  const res = await apiFetch<OrganizerPaymentRecordDto[]>(
    `/payments/organizer/records${query ? `?${query}` : ''}`,
  );
  return { records: res.data, meta: res.meta };
}
