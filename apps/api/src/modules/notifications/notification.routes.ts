import { Router, type RequestHandler } from 'express';
import type { NotificationController } from './notification.controller';

export function createNotificationsRouter(
  controller: NotificationController,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.get('/', authenticate, controller.list);

  return router;
}
