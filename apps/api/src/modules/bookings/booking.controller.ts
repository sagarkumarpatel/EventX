import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors';
import { sendSuccess } from '../../shared/response';
import {
  bookingIdParamSchema,
  createBookingSchema,
  idempotencyKeyHeaderSchema,
  listBookingsQuerySchema,
} from './booking.schema';
import type { BookingService } from './booking.service';

export class BookingController {
  constructor(private readonly bookingService: BookingService) {}

  public create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }

      const idempotencyKey = idempotencyKeyHeaderSchema.parse(req.header('idempotency-key'));
      const input = createBookingSchema.parse(req.body);
      const result = await this.bookingService.createBooking(
        req.user,
        input,
        idempotencyKey,
        req.baseUrl || '/api/v1/bookings',
      );

      if (result.replayed) {
        res.setHeader('X-Idempotent-Replay', 'true');
      }

      sendSuccess(res, result.booking, result.statusCode);
    } catch (error) {
      next(error);
    }
  };

  public listMine = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }

      const query = listBookingsQuerySchema.parse(req.query);
      const result = await this.bookingService.listMyBookings(req.user, query);
      sendSuccess(res, result.bookings, 200, result.meta);
    } catch (error) {
      next(error);
    }
  };

  public getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }

      const { id } = bookingIdParamSchema.parse(req.params);
      const booking = await this.bookingService.getBookingById(req.user, id);
      sendSuccess(res, booking, 200);
    } catch (error) {
      next(error);
    }
  };

  public cancel = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }

      const { id } = bookingIdParamSchema.parse(req.params);
      const booking = await this.bookingService.cancelBooking(req.user, id);
      sendSuccess(res, booking, 200);
    } catch (error) {
      next(error);
    }
  };
}
