import { UserRole } from '@eventx/shared-types';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../../middleware/authorize';
import type { AnalyticsController } from './analytics.controller';

export function createAnalyticsRouter(
  controller: AnalyticsController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  const adminOnly = requireRole(UserRole.ADMIN);

  router.use(authenticate, adminOnly);

  router.get('/overview', controller.getOverview);
  router.get('/trends', controller.getTrends);
  router.get('/events', controller.getEventPerformance);

  return router;
}
