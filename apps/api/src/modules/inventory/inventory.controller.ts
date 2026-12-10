import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors';
import { sendSuccess } from '../../shared/response';
import {
  eventIdInventoryParamSchema,
  listEventSeatsQuerySchema,
  setEventPricingSchema,
  updateSeatStatusSchema,
} from './inventory.schema';
import type { InventoryService } from './inventory.service';

export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  public setPricing = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { eventId } = eventIdInventoryParamSchema.parse(req.params);
      const input = setEventPricingSchema.parse(req.body);
      const tiers = await this.inventoryService.setEventPricing(req.user, eventId, input);
      sendSuccess(res, tiers, 200);
    } catch (error) {
      next(error);
    }
  };

  public getPricing = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { eventId } = eventIdInventoryParamSchema.parse(req.params);
      const tiers = await this.inventoryService.getEventPricing(eventId, req.user);
      sendSuccess(res, tiers, 200);
    } catch (error) {
      next(error);
    }
  };

  public getSeats = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { eventId } = eventIdInventoryParamSchema.parse(req.params);
      const query = listEventSeatsQuerySchema.parse(req.query);
      const availability = await this.inventoryService.getEventSeats(eventId, query, req.user);
      sendSuccess(res, availability, 200);
    } catch (error) {
      next(error);
    }
  };

  public updateSeatStatus = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { eventId } = eventIdInventoryParamSchema.parse(req.params);
      const input = updateSeatStatusSchema.parse(req.body);
      const seats = await this.inventoryService.updateSeatStatus(req.user, eventId, input);
      sendSuccess(res, seats, 200);
    } catch (error) {
      next(error);
    }
  };
}
