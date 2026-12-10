import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors';
import { sendSuccess } from '../../shared/response';
import { listUsersQuerySchema, updateProfileSchema } from './users.schema';
import type { UsersService } from './users.service';

export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  public getMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const profile = await this.usersService.getProfile(req.user.id);
      sendSuccess(res, profile, 200);
    } catch (error) {
      next(error);
    }
  };

  public updateMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const input = updateProfileSchema.parse(req.body);
      const profile = await this.usersService.updateProfile(req.user.id, input);
      sendSuccess(res, profile, 200);
    } catch (error) {
      next(error);
    }
  };

  public listUsers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { page, limit } = listUsersQuerySchema.parse(req.query);
      const result = await this.usersService.listUsers(page, limit);
      sendSuccess(res, result.users, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };
}
