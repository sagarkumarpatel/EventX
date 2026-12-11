import crypto from 'node:crypto';
import { z } from 'zod';
import { BadRequestError, UnauthorizedError } from '../../shared/errors';
import type {
  ParsedProviderWebhookEvent,
  PaymentProviderAdapter,
  ProviderCreateOrderInput,
  ProviderCreateOrderResult,
  ProviderRefundInput,
  ProviderRefundResult,
  ProviderVerificationResult,
} from './payment-provider.interface';

interface SandboxOrderState {
  providerOrderId: string;
  providerPaymentId: string;
  status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
  amountMinor: number;
  currency: string;
  failureReason?: string;
}

const sandboxWebhookPayloadSchema = z.object({
  providerEventId: z.string().trim().min(1, 'providerEventId is required').max(128),
  eventType: z.enum(['payment.succeeded', 'payment.failed']),
  providerOrderId: z.string().trim().min(1, 'providerOrderId is required').max(128),
  providerPaymentId: z.string().trim().min(1, 'providerPaymentId is required').max(128),
  amountMinor: z.number().int().min(1),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/),
  failureReason: z.string().trim().max(500).optional(),
});

export interface SandboxPaymentProviderConfig {
  webhookSecret: string;
  toleranceSeconds: number;
}

export class SandboxPaymentProvider implements PaymentProviderAdapter {
  public readonly providerName = 'sandbox';
  private readonly orders = new Map<string, SandboxOrderState>();

  constructor(private readonly config: SandboxPaymentProviderConfig) {}

  public async createOrder(input: ProviderCreateOrderInput): Promise<ProviderCreateOrderResult> {
    const providerOrderId = `sb_ord_${crypto.randomUUID()}`;
    const providerPaymentId = `sb_pay_${crypto.randomUUID()}`;

    this.orders.set(providerOrderId, {
      providerOrderId,
      providerPaymentId,
      status: 'PROCESSING',
      amountMinor: input.amountMinor,
      currency: input.currency,
    });

    return {
      providerOrderId,
      providerPaymentId,
      status: 'PROCESSING',
      checkoutUrl: `/bookings/${input.bookingId}?paymentOrderId=${providerOrderId}`,
    };
  }

  public signWebhookPayload(
    rawPayload: string | Buffer,
    timestampSeconds = Math.floor(Date.now() / 1000),
  ): string {
    const bodyText = Buffer.isBuffer(rawPayload) ? rawPayload.toString('utf8') : rawPayload;
    const signature = crypto
      .createHmac('sha256', this.config.webhookSecret)
      .update(`${timestampSeconds}.${bodyText}`)
      .digest('hex');
    return `t=${timestampSeconds},v1=${signature}`;
  }

  public verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): void {
    if (!signatureHeader || signatureHeader.trim().length === 0) {
      throw new UnauthorizedError('Missing payment webhook signature header');
    }

    const parts = new Map<string, string>();
    for (const segment of signatureHeader.split(',')) {
      const idx = segment.indexOf('=');
      if (idx > 0) {
        parts.set(segment.slice(0, idx).trim(), segment.slice(idx + 1).trim());
      }
    }

    const timestampStr = parts.get('t');
    const providedSig = parts.get('v1');
    if (!timestampStr || !providedSig) {
      throw new UnauthorizedError('Malformed payment webhook signature header');
    }

    const timestampSeconds = Number(timestampStr);
    if (!Number.isFinite(timestampSeconds)) {
      throw new UnauthorizedError('Invalid webhook signature timestamp');
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSeconds - timestampSeconds) > this.config.toleranceSeconds) {
      throw new UnauthorizedError('Webhook signature timestamp outside tolerance window');
    }

    const expectedSig = crypto
      .createHmac('sha256', this.config.webhookSecret)
      .update(`${timestampSeconds}.${rawBody.toString('utf8')}`)
      .digest('hex');

    const providedBuf = Buffer.from(providedSig, 'hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw new UnauthorizedError('Invalid payment webhook signature');
    }
  }

  public parseWebhookEvent(rawBody: Buffer): ParsedProviderWebhookEvent {
    let jsonObj: unknown;
    try {
      jsonObj = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestError('Invalid JSON payload in payment webhook');
    }

    const parsed = sandboxWebhookPayloadSchema.parse(jsonObj);
    const existing = this.orders.get(parsed.providerOrderId);
    if (existing) {
      existing.status = parsed.eventType === 'payment.succeeded' ? 'SUCCEEDED' : 'FAILED';
      existing.failureReason = parsed.failureReason;
    }

    return {
      providerEventId: parsed.providerEventId,
      eventType: parsed.eventType,
      providerOrderId: parsed.providerOrderId,
      providerPaymentId: parsed.providerPaymentId,
      amountMinor: parsed.amountMinor,
      currency: parsed.currency,
      failureReason: parsed.failureReason,
      rawPayload: jsonObj as Record<string, unknown>,
    };
  }

  public async verifyPaymentWithProvider(
    providerOrderId: string,
    providerPaymentId: string | null,
  ): Promise<ProviderVerificationResult> {
    const state = this.orders.get(providerOrderId);
    if (state) {
      return {
        providerOrderId: state.providerOrderId,
        providerPaymentId: state.providerPaymentId,
        status: state.status,
        amountMinor: state.amountMinor,
        currency: state.currency,
        failureReason: state.failureReason,
      };
    }

    return {
      providerOrderId,
      providerPaymentId: providerPaymentId ?? `sb_pay_unknown`,
      status: 'PROCESSING',
      amountMinor: 0,
      currency: 'USD',
    };
  }

  public setOrderOutcome(
    providerOrderId: string,
    status: 'SUCCEEDED' | 'FAILED',
    failureReason?: string,
  ): void {
    const state = this.orders.get(providerOrderId);
    if (state) {
      state.status = status;
      state.failureReason = failureReason;
    }
  }

  public async refundPayment(input: ProviderRefundInput): Promise<ProviderRefundResult> {
    return {
      providerRefundId: `sb_ref_${crypto.randomUUID()}`,
      refundedMinor: input.amountMinor,
    };
  }
}
