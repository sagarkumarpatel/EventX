import { UserRole } from '@eventx/shared-types';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../../middleware/authorize';
import type { UsersController } from './users.controller';

export function createUsersRouter(
  controller: UsersController,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.get('/me', authenticate, controller.getMe);
  router.patch('/me', authenticate, controller.updateMe);
  router.get('/', authenticate, requireRole(UserRole.ADMIN), controller.listUsers);

  return router;
}
