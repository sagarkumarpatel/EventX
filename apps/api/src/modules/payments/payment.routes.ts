import { UserRole } from '@eventx/shared-types';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../../middleware/authorize';
import type { PaymentController } from './payment.controller';

export function createPaymentsRouter(
  controller: PaymentController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  const organizerOnly = requireRole(UserRole.ORGANIZER);

  router.post('/orders', authenticate, controller.createOrder);
  router.get('/', authenticate, controller.listMine);
  router.get(
    '/organizer/overview',
    authenticate,
    organizerOnly,
    controller.getOrganizerRevenueOverview,
  );
  router.get(
    '/organizer/records',
    authenticate,
    organizerOnly,
    controller.listOrganizerPaymentRecords,
  );
  router.get('/:id', authenticate, controller.getById);
  router.get('/:id/verify', authenticate, controller.verify);
  router.post('/:id/refund', authenticate, controller.refund);
  router.post('/:id/sandbox-complete', authenticate, controller.sandboxComplete);

  return router;
}

export function createPaymentWebhookRouter(controller: PaymentController): Router {
  const router = Router();

  router.post('/payments', controller.handleWebhook);

  return router;
}
