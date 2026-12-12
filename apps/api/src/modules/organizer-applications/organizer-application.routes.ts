import { UserRole } from '@eventx/shared-types';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../../middleware/authorize';
import type { OrganizerApplicationController } from './organizer-application.controller';

export function createOrganizerApplicationsRouter(
  controller: OrganizerApplicationController,
  authenticate: RequestHandler,
  writeRateLimiter?: RequestHandler,
): Router {
  const router = Router();
  const limitMiddleware: RequestHandler = writeRateLimiter ?? ((_req, _res, next) => next());

  router.post('/', authenticate, limitMiddleware, controller.submit);
  router.get('/me', authenticate, controller.listMine);

  return router;
}

export function createAdminOrganizerApplicationsRouter(
  controller: OrganizerApplicationController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.use(authenticate, requireRole(UserRole.ADMIN));

  router.get('/', controller.listAdmin);
  router.patch('/:id/review', controller.review);

  return router;
}
