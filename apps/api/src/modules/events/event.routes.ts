import { UserRole } from '@eventx/shared-types';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../../middleware/authorize';
import type { EventController } from './event.controller';

export function createEventsRouter(
  controller: EventController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  const organizerOnly = requireRole(UserRole.ORGANIZER);

  router.get('/', controller.listPublic);
  router.get('/popular', controller.listPopular);
  router.get('/mine', authenticate, organizerOnly, controller.listMine);
  router.get('/manage/:id', authenticate, organizerOnly, controller.getManaged);
  router.get('/:idOrSlug', controller.getPublic);

  router.post('/', authenticate, organizerOnly, controller.create);
  router.patch('/:id', authenticate, organizerOnly, controller.update);
  router.post('/:id/publish', authenticate, organizerOnly, controller.publish);
  router.post('/:id/cancel', authenticate, organizerOnly, controller.cancel);
  router.post('/:id/cancel-request', authenticate, organizerOnly, controller.requestCancellation);

  return router;
}
