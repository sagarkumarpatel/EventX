import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors';
import { sendSuccess } from '../../shared/response';
import {
  adminListOrganizerApplicationsQuerySchema,
  createOrganizerApplicationSchema,
  organizerApplicationUuidParamSchema,
  reviewOrganizerApplicationSchema,
} from './organizer-application.schema';
import type { OrganizerApplicationService } from './organizer-application.service';

export class OrganizerApplicationController {
  constructor(private readonly service: OrganizerApplicationService) {}

  public submit = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const input = createOrganizerApplicationSchema.parse(req.body);
      const created = await this.service.submitApplication({
        userId: req.user.id,
        input,
        ipAddress: req.ip,
      });
      sendSuccess(res, created, 201);
    } catch (error) {
      next(error);
    }
  };

  public listMine = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const applications = await this.service.listMyApplications(req.user.id);
      sendSuccess(res, applications, 200);
    } catch (error) {
      next(error);
    }
  };

  public listAdmin = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filters = adminListOrganizerApplicationsQuerySchema.parse(req.query);
      const result = await this.service.listAdminApplications(filters);
      sendSuccess(res, result.applications, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public review = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = organizerApplicationUuidParamSchema.parse(req.params);
      const input = reviewOrganizerApplicationSchema.parse(req.body);
      const updated = await this.service.reviewApplication({
        applicationId: id,
        actorId: req.user.id,
        input,
        ipAddress: req.ip,
      });
      sendSuccess(res, updated, 200);
    } catch (error) {
      next(error);
    }
  };
}
