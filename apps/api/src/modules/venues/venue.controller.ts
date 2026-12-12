import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors';
import { sendSuccess } from '../../shared/response';
import {
  addVenueSeatsSchema,
  createVenueSchema,
  listVenuesQuerySchema,
  updateVenueSchema,
  venueIdParamSchema,
} from './venue.schema';
import type { VenueService } from './venue.service';

export class VenueController {
  constructor(private readonly venueService: VenueService) {}

  public create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const input = createVenueSchema.parse(req.body);
      const venue = await this.venueService.createVenue(req.user, input);
      sendSuccess(res, venue, 201);
    } catch (error) {
      next(error);
    }
  };

  public listPublic = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = listVenuesQuerySchema.parse(req.query);
      const result = await this.venueService.listVenues(query);
      sendSuccess(res, result.venues, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public listMine = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const query = listVenuesQuerySchema.parse(req.query);
      const result = await this.venueService.listVenues(query, req.user.id);
      sendSuccess(res, result.venues, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = venueIdParamSchema.parse(req.params);
      const venue = await this.venueService.getVenueById(id);
      sendSuccess(res, venue, 200);
    } catch (error) {
      next(error);
    }
  };

  public update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = venueIdParamSchema.parse(req.params);
      const input = updateVenueSchema.parse(req.body);
      const venue = await this.venueService.updateVenue(req.user, id, input);
      sendSuccess(res, venue, 200);
    } catch (error) {
      next(error);
    }
  };

  public addSeats = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = venueIdParamSchema.parse(req.params);
      const input = addVenueSeatsSchema.parse(req.body);
      const result = await this.venueService.addSeats(req.user, id, input);
      sendSuccess(res, result, 201);
    } catch (error) {
      next(error);
    }
  };

  public remove = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const { id } = venueIdParamSchema.parse(req.params);
      const result = await this.venueService.deleteVenue(req.user, id);
      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };
}
