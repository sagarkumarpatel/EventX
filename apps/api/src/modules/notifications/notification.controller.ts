import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors';
import { sendSuccess } from '../../shared/response';
import { listNotificationsQuerySchema } from './notification.schema';
import type { NotificationService } from './notification.service';

export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  public list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }

      const query = listNotificationsQuerySchema.parse(req.query);
      const result = await this.notificationService.listNotifications(req.user, query);
      sendSuccess(res, result.notifications, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };
}
