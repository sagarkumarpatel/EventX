import { UserRole } from '@eventx/shared-types';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../../middleware/authorize';
import type { InventoryController } from './inventory.controller';

export function createInventoryRouter(
  controller: InventoryController,
  authenticate: RequestHandler,
  optionalAuthenticate: RequestHandler,
): Router {
  const router = Router({ mergeParams: true });
  const organizerOrAdmin = requireRole(UserRole.ORGANIZER, UserRole.ADMIN);

  router.get('/pricing', optionalAuthenticate, controller.getPricing);
  router.put('/pricing', authenticate, organizerOrAdmin, controller.setPricing);

  router.get('/seats', optionalAuthenticate, controller.getSeats);
  router.patch('/seats/status', authenticate, organizerOrAdmin, controller.updateSeatStatus);

  return router;
}
