import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors';
import { sendSuccess } from '../../shared/response';
import {
  createPaymentOrderSchema,
  listPaymentsQuerySchema,
  paymentIdParamSchema,
  paymentIdempotencyKeySchema,
} from './payment.schema';
import type { PaymentService } from './payment.service';

export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  public createOrder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }

      const idempotencyKey = paymentIdempotencyKeySchema.parse(req.header('idempotency-key'));
      const input = createPaymentOrderSchema.parse(req.body);
      const result = await this.paymentService.createPaymentOrder(
        req.user,
        input,
        idempotencyKey,
        req.originalUrl.split('?')[0] || '/api/v1/payments/orders',
      );

      if (result.replayed) {
        res.setHeader('X-Idempotent-Replay', 'true');
      }

      sendSuccess(res, result.payment, result.statusCode);
    } catch (error) {
      next(error);
    }
  };

  public listMine = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }

      const query = listPaymentsQuerySchema.parse(req.query);
      const result = await this.paymentService.listPayments(req.user, query);
      sendSuccess(res, result.payments, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }

      const { id } = paymentIdParamSchema.parse(req.params);
      const payment = await this.paymentService.getPaymentById(req.user, id);
      sendSuccess(res, payment, 200);
    } catch (error) {
      next(error);
    }
  };

  public verify = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }

      const { id } = paymentIdParamSchema.parse(req.params);
      const verification = await this.paymentService.verifyPaymentStatus(req.user, id);
      sendSuccess(res, verification, 200);
    } catch (error) {
      next(error);
    }
  };
}
