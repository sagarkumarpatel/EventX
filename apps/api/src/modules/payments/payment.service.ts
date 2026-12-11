import {
  PaymentStatus,
  UserRole,
  type PaginationMeta,
  type PaymentDto,
} from '@eventx/shared-types';
import type { Logger } from 'pino';
import { hashToken } from '../../shared/crypto';
import { ForbiddenError, NotFoundError } from '../../shared/errors';
import type { AuthenticatedUser } from '../../types/express';
import type { PaymentProviderAdapter } from './payment-provider.interface';
import type { PaymentRepository } from './payment.repository';
import type { CreatePaymentOrderInput, ListPaymentsQuery } from './payment.schema';
import {
  toPaymentDto,
  type CreatePaymentOrderResult,
  type PaymentVerificationResponse,
} from './payment.types';

export class PaymentService {
  constructor(
    private readonly paymentRepo: PaymentRepository,
    private readonly provider: PaymentProviderAdapter,
    private readonly logger?: Logger,
  ) {}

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

    return {
      payment: dto,
      providerStatus: providerResult.status,
      synchronized: false,
    };
  }
}
