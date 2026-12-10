import type { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../shared/response';
import type { HealthService } from './health.service';

export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  public liveness = (_req: Request, res: Response): void => {
    const result = this.healthService.getLiveness();
    sendSuccess(res, result, 200);
  };

  public readiness = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.healthService.getReadiness();
      const statusCode = result.status === 'ok' ? 200 : 503;
      sendSuccess(res, result, statusCode);
    } catch (error) {
      next(error);
    }
  };
}
