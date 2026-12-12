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
  router.get('/events/:id/overview', controller.getEventOverview);
  router.patch('/events/:id/status', controller.moderateEvent);
  router.delete('/events/:id', controller.deleteEvent);

  router.get('/bookings', controller.listBookings);
  router.get('/payments', controller.listPayments);
  router.get('/notifications', controller.listNotifications);
  router.get('/audit-logs', controller.listAuditLogs);

  router.get('/event-cancellation-requests', controller.listCancellationRequests);
  router.patch('/event-cancellation-requests/:id/review', controller.reviewCancellationRequest);

  return router;
}
