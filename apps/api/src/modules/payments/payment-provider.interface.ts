export interface ProviderCreateOrderInput {
  bookingId: string;
  userId: string;
  amountMinor: number;
  currency: string;
  attemptNumber: number;
  idempotencyKey: string;
}

export interface ProviderCreateOrderResult {
  providerOrderId: string;
  providerPaymentId: string;
  status: 'PENDING' | 'PROCESSING';
  checkoutUrl: string;
}

export type ProviderWebhookEventType = 'payment.succeeded' | 'payment.failed';

export interface ParsedProviderWebhookEvent {
  providerEventId: string;
  eventType: ProviderWebhookEventType;
  providerOrderId: string;
  providerPaymentId: string;
  amountMinor: number;
  currency: string;
  failureReason?: string;
  rawPayload: Record<string, unknown>;
}

export interface ProviderVerificationResult {
  providerOrderId: string;
  providerPaymentId: string;
  status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
  amountMinor: number;
  currency: string;
  failureReason?: string;
}

export interface ProviderRefundInput {
  providerPaymentId: string;
  amountMinor: number;
  currency: string;
  reason: string;
  idempotencyKey: string;
}

export interface ProviderRefundResult {
  providerRefundId: string;
  refundedMinor: number;
}

export interface PaymentProviderAdapter {
  readonly providerName: string;
  createOrder(input: ProviderCreateOrderInput): Promise<ProviderCreateOrderResult>;
  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): void;
  parseWebhookEvent(rawBody: Buffer): ParsedProviderWebhookEvent;
  verifyPaymentWithProvider(
    providerOrderId: string,
    providerPaymentId: string | null,
  ): Promise<ProviderVerificationResult>;
  refundPayment(input: ProviderRefundInput): Promise<ProviderRefundResult>;
}
