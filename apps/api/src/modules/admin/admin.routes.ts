import { UserRole } from '@eventx/shared-types';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../../middleware/authorize';
import type { AdminController } from './admin.controller';

export function createAdminRouter(
  controller: AdminController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  const adminOnly = requireRole(UserRole.ADMIN);

  router.use(authenticate, adminOnly);

  router.get('/users', controller.listUsers);
  router.patch('/users/:id', controller.updateUser);

  router.get('/events', controller.listEvents);
  router.patch('/events/:id/status', controller.moderateEvent);

  router.get('/bookings', controller.listBookings);
  router.get('/audit-logs', controller.listAuditLogs);

  return router;
}
