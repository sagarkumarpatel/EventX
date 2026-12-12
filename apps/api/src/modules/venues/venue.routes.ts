import { UserRole } from '@eventx/shared-types';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../../middleware/authorize';
import type { VenueController } from './venue.controller';

export function createVenuesRouter(
  controller: VenueController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  const organizerOnly = requireRole(UserRole.ORGANIZER);

  router.get('/', controller.listPublic);
  router.get('/mine', authenticate, organizerOnly, controller.listMine);
  router.get('/:id', controller.getById);

  router.post('/', authenticate, organizerOnly, controller.create);
  router.patch('/:id', authenticate, organizerOnly, controller.update);
  router.delete('/:id', authenticate, organizerOnly, controller.remove);
  router.post('/:id/seats', authenticate, organizerOnly, controller.addSeats);

  return router;
}
