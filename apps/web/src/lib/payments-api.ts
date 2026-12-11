import type {
  ListPaymentsQueryDto,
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
    case 'PROCESSING':
    case 'PENDING':
      return 'bg-amber-50 text-amber-800 border-amber-200';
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
