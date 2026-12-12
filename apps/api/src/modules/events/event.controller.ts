import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors';
import { sendSuccess } from '../../shared/response';
import { publishPricingOptionsSchema } from '../inventory/inventory.schema';
import {
  createEventCancellationRequestSchema,
  createEventSchema,
  eventIdOrSlugParamSchema,
  eventIdParamSchema,
  listOrganizerEventsQuerySchema,
  listPopularEventsQuerySchema,
  listPublicEventsQuerySchema,
  updateEventSchema,
} from './event.schema';
import type { EventService } from './event.service';

export class EventController {
  constructor(private readonly eventService: EventService) {}

  public listPublic = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = listPublicEventsQuerySchema.parse(req.query);
      const result = await this.eventService.listPublicEvents(query);
      res.setHeader('X-Cache', result.cacheStatus);
      sendSuccess(res, result.events, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public listPopular = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = listPopularEventsQuerySchema.parse(req.query);
      const result = await this.eventService.listPopularEvents(query);
      res.setHeader('X-Cache', result.cacheStatus);
      sendSuccess(res, result.events, 200);
    } catch (error) {
      next(error);
    }
  };

  public getPublic = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { idOrSlug } = eventIdOrSlugParamSchema.parse(req.params);
      const result = await this.eventService.getPublicEvent(idOrSlug);
      res.setHeader('X-Cache', result.cacheStatus);
      sendSuccess(res, result.event, 200);
    } catch (error) {
      next(error);
    }
  };

  public listMine = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const query = listOrganizerEventsQuerySchema.parse(req.query);
      const result = await this.eventService.listOrganizerEvents(req.user, query);
      sendSuccess(res, result.events, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public getManaged = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = eventIdParamSchema.parse(req.params);
      const event = await this.eventService.getManagedEvent(req.user, id);
      sendSuccess(res, event, 200);
    } catch (error) {
      next(error);
    }
  };

  public create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const input = createEventSchema.parse(req.body);
      const event = await this.eventService.createEvent(req.user, input);
      sendSuccess(res, event, 201);
    } catch (error) {
      next(error);
    }
  };

  public update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = eventIdParamSchema.parse(req.params);
      const input = updateEventSchema.parse(req.body);
      const event = await this.eventService.updateEvent(req.user, id, input);
      sendSuccess(res, event, 200);
    } catch (error) {
      next(error);
    }
  };

  public publish = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = eventIdParamSchema.parse(req.params);
      const hasBody =
        req.body !== undefined &&
        req.body !== null &&
        typeof req.body === 'object' &&
        Object.keys(req.body as Record<string, unknown>).length > 0;
      const pricingOptions = hasBody ? publishPricingOptionsSchema.parse(req.body) : undefined;
      const event = await this.eventService.publishEvent(req.user, id, pricingOptions);
      sendSuccess(res, event, 200);
    } catch (error) {
      next(error);
    }
  };

  public cancel = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = eventIdParamSchema.parse(req.params);
      const event = await this.eventService.cancelEvent(req.user, id);
      sendSuccess(res, event, 200);
    } catch (error) {
      next(error);
    }
  };

  public requestCancellation = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = eventIdParamSchema.parse(req.params);
      const input = createEventCancellationRequestSchema.parse(req.body);
      const created = await this.eventService.requestCancellation(req.user, id, input.reason);
      sendSuccess(res, created, 201);
    } catch (error) {
      next(error);
    }
  };
}
