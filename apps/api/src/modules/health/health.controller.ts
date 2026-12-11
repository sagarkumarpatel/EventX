import type { NextFunction, Request, Response } from 'express';
import type { RedisCacheService } from '../../infrastructure/cache';
import type { CircuitBreaker } from '../../shared/resilience';
import { sendSuccess } from '../../shared/response';
import type { HealthService } from './health.service';

export class HealthController {
  constructor(
    private readonly healthService: HealthService,
    private readonly cacheService?: RedisCacheService,
    private readonly circuitBreakers: CircuitBreaker[] = [],
  ) {}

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

  public cacheStats = (_req: Request, res: Response): void => {
    const stats = this.cacheService?.getStats() ?? {
      hits: 0,
      misses: 0,
      bypasses: 0,
      sets: 0,
      invalidations: 0,
      hitRate: 0,
    };
    sendSuccess(res, stats, 200);
  };

  public resilience = (_req: Request, res: Response): void => {
    sendSuccess(
      res,
      {
        circuitBreakers: this.circuitBreakers.map((breaker) => breaker.getSnapshot()),
      },
      200,
    );
  };
}
