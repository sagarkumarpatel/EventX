import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors';
import { sendSuccess } from '../../shared/response';
import {
  adminListAuditLogsQuerySchema,
  adminListBookingsQuerySchema,
  adminListEventsQuerySchema,
  adminListUsersQuerySchema,
  adminModerateEventSchema,
  adminUpdateUserSchema,
  adminUuidParamSchema,
} from './admin.schema';
import type { AdminService } from './admin.service';

export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  public listUsers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filters = adminListUsersQuerySchema.parse(req.query);
      const result = await this.adminService.listUsers(filters);
      sendSuccess(res, result.users, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public updateUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = adminUuidParamSchema.parse(req.params);
      const input = adminUpdateUserSchema.parse(req.body);
      const updated = await this.adminService.updateUser({
        targetUserId: id,
        actorId: req.user.id,
        input,
        ipAddress: req.ip,
      });
      sendSuccess(res, updated, 200);
    } catch (error) {
      next(error);
    }
  };

  public listEvents = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filters = adminListEventsQuerySchema.parse(req.query);
      const result = await this.adminService.listEvents(filters);
      sendSuccess(res, result.events, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public moderateEvent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = adminUuidParamSchema.parse(req.params);
      const input = adminModerateEventSchema.parse(req.body);
      const updated = await this.adminService.moderateEvent({
        eventId: id,
        actorId: req.user.id,
        input,
        ipAddress: req.ip,
      });
      sendSuccess(res, updated, 200);
    } catch (error) {
      next(error);
    }
  };

  public listBookings = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filters = adminListBookingsQuerySchema.parse(req.query);
      const result = await this.adminService.listBookings(filters);
      sendSuccess(res, result.bookings, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public listAuditLogs = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filters = adminListAuditLogsQuerySchema.parse(req.query);
      const result = await this.adminService.listAuditLogs(filters);
      sendSuccess(res, result.logs, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };
}
