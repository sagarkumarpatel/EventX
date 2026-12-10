import { Router, type RequestHandler } from 'express';
import type { AuthController } from './auth.controller';

export function createAuthRouter(
  controller: AuthController,
  authRateLimiter: RequestHandler,
): Router {
  const router = Router();

  router.post('/register', authRateLimiter, controller.register);
  router.post('/login', authRateLimiter, controller.login);
  router.post('/refresh', authRateLimiter, controller.refresh);
  router.post('/logout', controller.logout);

  return router;
}
