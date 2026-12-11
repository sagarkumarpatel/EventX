import type { Logger } from 'pino';
import { ForbiddenError } from '../../shared/errors';
import { CircuitBreaker, withRetry, withTimeout } from '../../shared/resilience';
import type {
  ParsedProviderWebhookEvent,
  PaymentProviderAdapter,
  ProviderCreateOrderInput,
  ProviderCreateOrderResult,
  ProviderRefundInput,
  ProviderRefundResult,
  ProviderVerificationResult,
} from './payment-provider.interface';

export interface ResilientPaymentProviderConfig {
  timeoutMs: number;
  failureThreshold: number;
  resetTimeoutMs: number;
  retryAttempts?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
}

export class ResilientPaymentProvider implements PaymentProviderAdapter {
  public readonly providerName: string;
  public readonly circuitBreaker: CircuitBreaker;

  constructor(
    private readonly inner: PaymentProviderAdapter,
    private readonly config: ResilientPaymentProviderConfig,
    private readonly logger?: Logger,
  ) {
    this.providerName = inner.providerName;
    this.circuitBreaker = new CircuitBreaker({
      name: `payment-provider:${inner.providerName}`,
      failureThreshold: config.failureThreshold,
      resetTimeoutMs: config.resetTimeoutMs,
      logger,
    });
  }

  private async runProtected<T>(operationName: string, fn: () => Promise<T>): Promise<T> {
    return this.circuitBreaker.execute(() =>
      withRetry(() => withTimeout(fn, this.config.timeoutMs, operationName), {
        maxAttempts: this.config.retryAttempts ?? 2,
        baseDelayMs: this.config.retryBaseDelayMs ?? 100,
        maxDelayMs: this.config.retryMaxDelayMs ?? 1_000,
        operationName,
        logger: this.logger,
      }),
    );
  }

  public async createOrder(input: ProviderCreateOrderInput): Promise<ProviderCreateOrderResult> {
    return this.runProtected('PaymentProvider.createOrder', () => this.inner.createOrder(input));
  }

  public async verifyPaymentWithProvider(
    providerOrderId: string,
    providerPaymentId: string | null,
  ): Promise<ProviderVerificationResult> {
    return this.runProtected('PaymentProvider.verifyPaymentWithProvider', () =>
      this.inner.verifyPaymentWithProvider(providerOrderId, providerPaymentId),
    );
  }

  public async refundPayment(input: ProviderRefundInput): Promise<ProviderRefundResult> {
    return this.runProtected('PaymentProvider.refundPayment', () =>
      this.inner.refundPayment(input),
    );
  }

  public verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): void {
    this.inner.verifyWebhookSignature(rawBody, signatureHeader);
  }

  public parseWebhookEvent(rawBody: Buffer): ParsedProviderWebhookEvent {
    return this.inner.parseWebhookEvent(rawBody);
  }

  public signWebhookPayload(rawPayload: string | Buffer, timestampSeconds?: number): string {
    const candidate = this.inner as PaymentProviderAdapter & {
      signWebhookPayload?: (payload: string | Buffer, ts?: number) => string;
    };
    if (typeof candidate.signWebhookPayload !== 'function') {
      throw new ForbiddenError('Sandbox payment simulation is not supported by this provider');
    }
    return candidate.signWebhookPayload(rawPayload, timestampSeconds);
  }
}
