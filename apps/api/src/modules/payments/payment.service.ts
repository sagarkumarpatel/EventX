import crypto from 'node:crypto';
import {
  PaymentStatus,
  UserRole,
  type OrganizerPaymentRecordDto,
  type OrganizerRevenueOverviewDto,
  type PaginationMeta,
  type PaymentDto,
  type WebhookProcessingResultDto,
} from '@eventx/shared-types';
import type { Logger } from 'pino';
import { hashToken } from '../../shared/crypto';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../shared/errors';
import type { AuthenticatedUser } from '../../types/express';
import type { RedisHoldTracker } from '../bookings/booking.types';
import type {
  ParsedProviderWebhookEvent,
  PaymentProviderAdapter,
} from './payment-provider.interface';
import type { PaymentRepository } from './payment.repository';
import type {
  CreatePaymentOrderInput,
  ListPaymentsQuery,
  OrganizerPaymentRecordsQuery,
  OrganizerRevenueOverviewQuery,
  SandboxCompletePaymentInput,
} from './payment.schema';
import {
  toPaymentDto,
  type CreatePaymentOrderResult,
  type PaymentVerificationResponse,
} from './payment.types';

const HOLD_KEY_PREFIX = 'hold:booking:';

export class PaymentService {
  constructor(
    private readonly paymentRepo: PaymentRepository,
    private readonly provider: PaymentProviderAdapter,
    private readonly logger?: Logger,
    private readonly redis?: RedisHoldTracker,
    private readonly options: { allowSandboxSimulation?: boolean } = {},
  ) {}

  private async clearHoldFromRedis(bookingId: string): Promise<void> {
    if (!this.redis || typeof this.redis.del !== 'function') {
      return;
    }

    try {
      await this.redis.del(`${HOLD_KEY_PREFIX}${bookingId}`);
    } catch (err) {
      this.logger?.warn({ err, bookingId }, 'Failed to clear hold key in Redis after payment');
    }
  }

  private async applyVerifiedEvent(
    event: ParsedProviderWebhookEvent,
  ): Promise<WebhookProcessingResultDto> {
    const result = await this.paymentRepo.processWebhookEventAtomic({
      provider: this.provider.providerName,
      event,
    });

    if (result.deduplicated) {
      return {
        received: true,
        deduplicated: true,
        providerEventId: event.providerEventId,
        outcome: result.outcome,
      };
    }

    if (result.needsAutoRefund) {
      const autoReason =
        'Automatic refund: payment succeeded after reservation hold expired and seats were unavailable';
      const refund = await this.provider.refundPayment({
        providerPaymentId: result.providerPaymentId,
        amountMinor: result.amountMinor,
        currency: result.currency,
        reason: autoReason,
        idempotencyKey: `auto-refund:${result.paymentId}`,
      });

      await this.paymentRepo.finalizeRefundAtomic({
        paymentId: result.paymentId,
        actorId: null,
        action: 'LATE_PAYMENT_AUTO_REFUNDED',
        refundedMinor: refund.refundedMinor,
        providerRefundId: refund.providerRefundId,
        reason: autoReason,
      });

      return {
        received: true,
        deduplicated: false,
        providerEventId: event.providerEventId,
        paymentId: result.paymentId,
        bookingId: result.bookingId,
        outcome: 'LATE_PAYMENT_AUTO_REFUNDED',
      };
    }

    if (result.outcome === 'CONFIRMED' || result.outcome === 'LATE_PAYMENT_RECOVERED') {
      await this.clearHoldFromRedis(result.bookingId);
    }

    return {
      received: true,
      deduplicated: false,
      providerEventId: event.providerEventId,
      paymentId: result.paymentId,
      bookingId: result.bookingId,
      outcome: result.outcome,
    };
  }

  public async createPaymentOrder(
    actor: AuthenticatedUser,
    input: CreatePaymentOrderInput,
    idempotencyKey: string,
    requestPath = '/api/v1/payments/orders',
  ): Promise<CreatePaymentOrderResult> {
    const requestHash = hashToken(JSON.stringify({ bookingId: input.bookingId }));

    const prepared = await this.paymentRepo.preparePaymentOrderAttempt({
      userId: actor.id,
      isAdmin: actor.role === UserRole.ADMIN,
      bookingId: input.bookingId,
      provider: this.provider.providerName,
      idempotencyKey,
      requestPath,
      requestHash,
    });

    if (prepared.kind === 'replay') {
      return {
        replayed: true,
        statusCode: prepared.statusCode,
        payment: prepared.payment,
      };
    }

    let providerOrder;
    try {
      providerOrder = await this.provider.createOrder({
        bookingId: prepared.bookingId,
        userId: prepared.userId,
        amountMinor: prepared.amountMinor,
        currency: prepared.currency,
        attemptNumber: prepared.attemptNumber,
        idempotencyKey,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Payment provider order creation failed';
      this.logger?.error({ err, paymentId: prepared.paymentId }, reason);
      await this.paymentRepo.markOrderCreationFailed(prepared.paymentId, reason);
      throw err;
    }

    const saved = await this.paymentRepo.finalizePaymentOrderCreation({
      paymentId: prepared.paymentId,
      actorId: actor.id,
      idempotencyKey,
      requestPath,
      requestHash,
      providerOrderId: providerOrder.providerOrderId,
      providerPaymentId: providerOrder.providerPaymentId,
      status: providerOrder.status,
      checkoutUrl: providerOrder.checkoutUrl,
    });

    return {
      replayed: false,
      statusCode: 201,
      payment: toPaymentDto(saved),
    };
  }

  public async handleWebhook(
    rawBody: Buffer,
    signatureHeader: string | undefined,
  ): Promise<WebhookProcessingResultDto> {
    this.provider.verifyWebhookSignature(rawBody, signatureHeader);
    const event = this.provider.parseWebhookEvent(rawBody);
    return this.applyVerifiedEvent(event);
  }

  public async listPayments(
    actor: AuthenticatedUser,
    query: ListPaymentsQuery,
  ): Promise<{ payments: PaymentDto[]; meta: PaginationMeta }> {
    const { items, total } = await this.paymentRepo.listPayments({
      actorId: actor.id,
      isAdmin: actor.role === UserRole.ADMIN,
      query,
    });

    return {
      payments: items.map(toPaymentDto),
      meta: {
        page: query.page,
        limit: query.limit,
        totalItems: total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  public async getPaymentById(actor: AuthenticatedUser, paymentId: string): Promise<PaymentDto> {
    const payment = await this.paymentRepo.findById(paymentId);
    if (!payment) {
      throw new NotFoundError('Payment not found');
    }

    if (actor.role !== UserRole.ADMIN && payment.userId !== actor.id) {
      throw new ForbiddenError('You do not have permission to view this payment');
    }

    return toPaymentDto(payment);
  }

  public async verifyPaymentStatus(
    actor: AuthenticatedUser,
    paymentId: string,
  ): Promise<PaymentVerificationResponse> {
    const payment = await this.paymentRepo.findById(paymentId);
    if (!payment) {
      throw new NotFoundError('Payment not found');
    }

    if (actor.role !== UserRole.ADMIN && payment.userId !== actor.id) {
      throw new ForbiddenError('You do not have permission to verify this payment');
    }

    const dto = toPaymentDto(payment);
    if (dto.status === PaymentStatus.SUCCEEDED || dto.status === PaymentStatus.REFUNDED) {
      return {
        payment: dto,
        providerStatus: 'SUCCEEDED',
        synchronized: false,
      };
    }

    const providerResult = await this.provider.verifyPaymentWithProvider(
      payment.providerOrderId,
      payment.providerPaymentId,
    );

    if (providerResult.status === 'FAILED' && dto.status !== PaymentStatus.FAILED) {
      const updated = await this.paymentRepo.markPaymentFailedFromVerification(
        payment.id,
        providerResult.failureReason,
      );
      return {
        payment: toPaymentDto(updated),
        providerStatus: 'FAILED',
        synchronized: true,
      };
    }

    if (providerResult.status === 'SUCCEEDED') {
      await this.applyVerifiedEvent({
        providerEventId: `verify:${payment.providerOrderId}`,
        eventType: 'payment.succeeded',
        providerOrderId: payment.providerOrderId,
        providerPaymentId: providerResult.providerPaymentId,
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        rawPayload: {
          source: 'server_verify',
          providerOrderId: payment.providerOrderId,
          providerPaymentId: providerResult.providerPaymentId,
        },
      });
      const refreshed = await this.paymentRepo.findById(payment.id);
      return {
        payment: refreshed ? toPaymentDto(refreshed) : dto,
        providerStatus: 'SUCCEEDED',
        synchronized: true,
      };
    }

    return {
      payment: dto,
      providerStatus: providerResult.status,
      synchronized: false,
    };
  }

  public async verifyPendingPaymentBeforeExpiry(payment: {
    id: string;
    providerOrderId: string;
    providerPaymentId: string | null;
    amountMinor: number;
    currency: string;
  }): Promise<'SUCCEEDED' | 'FAILED' | 'PENDING'> {
    try {
      const providerResult = await this.provider.verifyPaymentWithProvider(
        payment.providerOrderId,
        payment.providerPaymentId,
      );

      if (providerResult.status === 'SUCCEEDED') {
        await this.applyVerifiedEvent({
          providerEventId: `verify:${payment.providerOrderId}`,
          eventType: 'payment.succeeded',
          providerOrderId: payment.providerOrderId,
          providerPaymentId: providerResult.providerPaymentId,
          amountMinor: payment.amountMinor,
          currency: payment.currency,
          rawPayload: {
            source: 'expiry_sweep_verify',
            providerOrderId: payment.providerOrderId,
            providerPaymentId: providerResult.providerPaymentId,
          },
        });
        return 'SUCCEEDED';
      }

      if (providerResult.status === 'FAILED') {
        await this.paymentRepo.markPaymentFailedFromVerification(
          payment.id,
          providerResult.failureReason,
        );
        return 'FAILED';
      }

      return 'PENDING';
    } catch (err) {
      this.logger?.warn(
        { err, paymentId: payment.id },
        'Gateway verification failed during expiry sweep; keeping booking in PENDING_PAYMENT',
      );
      return 'PENDING';
    }
  }

  public async refundPayment(
    actor: AuthenticatedUser,
    paymentId: string,
    reason: string,
    ipAddress?: string,
  ): Promise<PaymentDto> {
    const prepared = await this.paymentRepo.prepareManualRefund({
      paymentId,
      actorId: actor.id,
      isAdmin: actor.role === UserRole.ADMIN,
    });

    const refundResult = await this.provider.refundPayment({
      providerPaymentId: prepared.providerPaymentId,
      amountMinor: prepared.amountMinor,
      currency: prepared.currency,
      reason,
      idempotencyKey: `refund:${prepared.paymentId}`,
    });

    const updated = await this.paymentRepo.finalizeRefundAtomic({
      paymentId: prepared.paymentId,
      actorId: actor.id,
      action: 'PAYMENT_REFUNDED',
      refundedMinor: refundResult.refundedMinor,
      providerRefundId: refundResult.providerRefundId,
      reason,
      ipAddress,
    });

    await this.clearHoldFromRedis(prepared.bookingId);
    return toPaymentDto(updated);
  }

  public async processEventCancellationRefund(params: {
    paymentId: string;
    bookingId: string;
    providerPaymentId: string;
    amountMinor: number;
    currency: string;
    actorId: string | null;
    reason?: string;
  }): Promise<'REFUNDED' | 'FAILED'> {
    const refundReason = params.reason ?? 'Event cancelled by organizer';
    try {
      const refundResult = await this.provider.refundPayment({
        providerPaymentId: params.providerPaymentId,
        amountMinor: params.amountMinor,
        currency: params.currency,
        reason: refundReason,
        idempotencyKey: `event-cancel-refund:${params.paymentId}`,
      });

      await this.paymentRepo.finalizeRefundAtomic({
        paymentId: params.paymentId,
        actorId: params.actorId,
        action: 'PAYMENT_REFUNDED',
        refundedMinor: refundResult.refundedMinor,
        providerRefundId: refundResult.providerRefundId,
        reason: refundReason,
      });

      return 'REFUNDED';
    } catch (err) {
      const errMessage = err instanceof Error ? err.message : 'Refund gateway call failed';
      this.logger?.warn(
        { err, paymentId: params.paymentId, bookingId: params.bookingId },
        'Refund initiation failed; marking payment as REFUND_FAILED for safe retry',
      );
      await this.paymentRepo.markRefundFailedAtomic({
        paymentId: params.paymentId,
        actorId: params.actorId,
        reason: errMessage,
      });
      return 'FAILED';
    }
  }

  public async simulateSandboxCompletion(
    actor: AuthenticatedUser,
    paymentId: string,
    input: SandboxCompletePaymentInput,
  ): Promise<WebhookProcessingResultDto> {
    const signer = this.provider as PaymentProviderAdapter & {
      signWebhookPayload?: (rawPayload: string | Buffer, timestampSeconds?: number) => string;
    };
    if (!this.options.allowSandboxSimulation || typeof signer.signWebhookPayload !== 'function') {
      throw new ForbiddenError('Sandbox payment simulation is disabled');
    }

    const payment = await this.paymentRepo.findById(paymentId);
    if (!payment) {
      throw new NotFoundError('Payment not found');
    }

    if (actor.role !== UserRole.ADMIN && payment.userId !== actor.id) {
      throw new ForbiddenError('You do not have permission to simulate this payment');
    }

    const dto = toPaymentDto(payment);
    if (dto.status !== PaymentStatus.PENDING && dto.status !== PaymentStatus.PROCESSING) {
      throw new BadRequestError(`Payment is already settled with status ${dto.status}`);
    }

    const rawJson = JSON.stringify({
      providerEventId: `sb_evt_${crypto.randomUUID()}`,
      eventType: input.outcome === 'SUCCEEDED' ? 'payment.succeeded' : 'payment.failed',
      providerOrderId: payment.providerOrderId,
      providerPaymentId: payment.providerPaymentId ?? `sb_pay_${crypto.randomUUID()}`,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      ...(input.outcome === 'FAILED'
        ? { failureReason: input.failureReason ?? 'Simulated card decline in sandbox' }
        : {}),
    });

    const rawBuffer = Buffer.from(rawJson, 'utf8');
    const signature = signer.signWebhookPayload(rawBuffer);
    return this.handleWebhook(rawBuffer, signature);
  }

  public async getOrganizerRevenueOverview(
    actor: AuthenticatedUser,
    query: OrganizerRevenueOverviewQuery,
  ): Promise<OrganizerRevenueOverviewDto> {
    if (actor.role !== UserRole.ORGANIZER) {
      throw new ForbiddenError('Only organizers can access organizer revenue overview');
    }

    return this.paymentRepo.getOrganizerRevenueOverview({
      organizerId: actor.id,
      eventId: query.eventId,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
    });
  }

  public async listOrganizerPaymentRecords(
    actor: AuthenticatedUser,
    query: OrganizerPaymentRecordsQuery,
  ): Promise<{ records: OrganizerPaymentRecordDto[]; meta: PaginationMeta }> {
    if (actor.role !== UserRole.ORGANIZER) {
      throw new ForbiddenError('Only organizers can access organizer payment records');
    }

    return this.paymentRepo.listOrganizerPaymentRecords({
      organizerId: actor.id,
      eventId: query.eventId,
      status: query.status,
      refundOnly: query.refundOnly === 'true',
      search: query.search,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      page: query.page,
      limit: query.limit,
    });
  }
}
