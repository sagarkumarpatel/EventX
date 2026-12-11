import type { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../shared/response';
import { analyticsFilterQuerySchema, eventPerformanceQuerySchema } from './analytics.schema';
import type { AnalyticsService } from './analytics.service';

export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  public getOverview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filters = analyticsFilterQuerySchema.parse(req.query);
      const result = await this.analyticsService.getOverview(filters);
      res.setHeader('X-Cache', result.cacheStatus);
      sendSuccess(res, result.overview, 200);
    } catch (error) {
      next(error);
    }
  };

  public getTrends = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filters = analyticsFilterQuerySchema.parse(req.query);
      const result = await this.analyticsService.getBookingTrends(filters);
      res.setHeader('X-Cache', result.cacheStatus);
      sendSuccess(res, result.trends, 200);
    } catch (error) {
      next(error);
    }
  };

  public getEventPerformance = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const filters = eventPerformanceQuerySchema.parse(req.query);
      const result = await this.analyticsService.getEventPerformance(filters);
      res.setHeader('X-Cache', result.cacheStatus);
      sendSuccess(res, result.performance, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };
}
