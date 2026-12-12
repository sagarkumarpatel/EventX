import type { NextFunction, Request, Response } from 'express';
import { BadRequestError, UnauthorizedError } from '../../shared/errors';
import { sendSuccess } from '../../shared/response';
import type { EventService } from '../events/event.service';
import {
  adminListAuditLogsQuerySchema,
  adminListBookingsQuerySchema,
  adminListCancellationRequestsQuerySchema,
  adminListEventsQuerySchema,
  adminListNotificationsQuerySchema,
  adminListPaymentsQuerySchema,
  adminListUsersQuerySchema,
  adminModerateEventSchema,
  adminReviewCancellationRequestSchema,
  adminUpdateUserSchema,
  adminUuidParamSchema,
} from './admin.schema';
import type { AdminService } from './admin.service';

export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly eventService?: EventService,
  ) {}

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

  public listCancellationRequests = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!this.eventService) {
        throw new BadRequestError('Event cancellation service is unavailable');
      }
      const query = adminListCancellationRequestsQuerySchema.parse(req.query);
      const result = await this.eventService.listCancellationRequests(query);
      sendSuccess(res, result.requests, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public reviewCancellationRequest = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      if (!this.eventService) {
        throw new BadRequestError('Event cancellation service is unavailable');
      }
      const { id } = adminUuidParamSchema.parse(req.params);
      const input = adminReviewCancellationRequestSchema.parse(req.body);
      const reviewed = await this.eventService.reviewCancellationRequest(
        req.user,
        id,
        input,
        req.ip,
      );
      sendSuccess(res, reviewed, 200);
    } catch (error) {
      next(error);
    }
  };

  public getEventOverview = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = adminUuidParamSchema.parse(req.params);
      const overview = await this.adminService.getEventOverview(id);
      sendSuccess(res, overview, 200);
    } catch (error) {
      next(error);
    }
  };

  public listPayments = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filters = adminListPaymentsQuerySchema.parse(req.query);
      const result = await this.adminService.listPayments(filters);
      sendSuccess(res, { payments: result.payments, totals: result.totals }, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public listNotifications = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const filters = adminListNotificationsQuerySchema.parse(req.query);
      const result = await this.adminService.listNotifications(filters);
      sendSuccess(res, result.notifications, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public deleteEvent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = adminUuidParamSchema.parse(req.params);
      const deleted = await this.adminService.deleteEvent({
        eventId: id,
        actorId: req.user.id,
        ipAddress: req.ip,
      });
      sendSuccess(res, deleted, 200);
    } catch (error) {
      next(error);
    }
  };
}
