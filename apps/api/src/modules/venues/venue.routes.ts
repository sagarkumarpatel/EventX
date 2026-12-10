import { UserRole } from '@eventx/shared-types';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../../middleware/authorize';
import type { VenueController } from './venue.controller';

export function createVenuesRouter(
  controller: VenueController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  const organizerOrAdmin = requireRole(UserRole.ORGANIZER, UserRole.ADMIN);

  router.get('/', controller.listPublic);
  router.get('/mine', authenticate, organizerOrAdmin, controller.listMine);
  router.get('/:id', controller.getById);

  router.post('/', authenticate, organizerOrAdmin, controller.create);
  router.patch('/:id', authenticate, organizerOrAdmin, controller.update);
  router.post('/:id/seats', authenticate, organizerOrAdmin, controller.addSeats);

  return router;
}
