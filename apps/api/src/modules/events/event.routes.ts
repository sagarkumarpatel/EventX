import { UserRole } from '@eventx/shared-types';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../../middleware/authorize';
import type { EventController } from './event.controller';

export function createEventsRouter(
  controller: EventController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  const organizerOrAdmin = requireRole(UserRole.ORGANIZER, UserRole.ADMIN);

  router.get('/', controller.listPublic);
  router.get('/popular', controller.listPopular);
  router.get('/mine', authenticate, organizerOrAdmin, controller.listMine);
  router.get('/manage/:id', authenticate, organizerOrAdmin, controller.getManaged);
  router.get('/:idOrSlug', controller.getPublic);

  router.post('/', authenticate, organizerOrAdmin, controller.create);
  router.patch('/:id', authenticate, organizerOrAdmin, controller.update);
  router.post('/:id/publish', authenticate, organizerOrAdmin, controller.publish);
  router.post('/:id/cancel', authenticate, organizerOrAdmin, controller.cancel);

  return router;
}
