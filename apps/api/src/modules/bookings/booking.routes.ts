import { Router, type RequestHandler } from 'express';
import type { BookingController } from './booking.controller';

export function createBookingsRouter(
  controller: BookingController,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.post('/', authenticate, controller.create);
  router.get('/', authenticate, controller.listMine);
  router.get('/:id', authenticate, controller.getById);
  router.post('/:id/cancel', authenticate, controller.cancel);

  return router;
}
