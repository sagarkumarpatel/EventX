import { UserRole } from '@eventx/shared-types';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../../middleware/authorize';
import type { UploadController } from './upload.controller';

export function createUploadsRouter(
  controller: UploadController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  const organizerOnly = requireRole(UserRole.ORGANIZER);

  router.post(
    '/cloudinary-signature',
    authenticate,
    organizerOnly,
    controller.createCloudinarySignature,
  );

  return router;
}
