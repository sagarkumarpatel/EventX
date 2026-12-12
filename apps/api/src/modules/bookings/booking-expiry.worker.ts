import type { Logger } from 'pino';
import type { PaymentService } from '../payments/payment.service';
import type { BookingRepository } from './booking.repository';
import type { RedisHoldTracker } from './booking.types';

export interface BookingExpiryWorkerConfig {
  sweepIntervalMs: number;
  batchSize?: number;
  maxBatchesPerRun?: number;
}

const HOLD_KEY_PREFIX = 'hold:booking:';

export class BookingExpiryWorker {
  private timer: NodeJS.Timeout | null = null;
  private inFlightSweep: Promise<number> | null = null;

  constructor(
    private readonly bookingRepo: BookingRepository,
    private readonly config: BookingExpiryWorkerConfig,
    private readonly redis?: RedisHoldTracker,
    private readonly logger?: Logger,
    private readonly paymentService?: PaymentService,
  ) {}

  public start(): void {
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.runOnce();
    }, this.config.sweepIntervalMs);
    this.timer.unref();

    this.logger?.info(
      { sweepIntervalMs: this.config.sweepIntervalMs },
      'Started reservation expiry cleanup worker',
    );
  }

  public async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    if (this.inFlightSweep) {
      await this.inFlightSweep;
    }
  }

  public async runOnce(): Promise<number> {
    if (this.inFlightSweep) {
      return 0;
    }

    const batchSize = this.config.batchSize ?? 50;
    const maxBatches = this.config.maxBatchesPerRun ?? 20;

    const sweepPromise = (async (): Promise<number> => {
      let totalExpired = 0;

      try {
        if (!this.paymentService) {
          for (let batch = 0; batch < maxBatches; batch += 1) {
            const expiredIds = await this.bookingRepo.expireStaleBookingsBatch(batchSize);
            if (expiredIds.length === 0) {
              break;
            }

            totalExpired += expiredIds.length;
            await this.clearExpiredHoldKeys(expiredIds);

            if (expiredIds.length < batchSize) {
              break;
            }
          }
        } else {
          const candidates = await this.bookingRepo.findStalePendingBookingsWithPayment(batchSize);
          const expiredIds: string[] = [];

          for (const candidate of candidates) {
            const payment = candidate.latestPayment;
            if (payment && (payment.status === 'PENDING' || payment.status === 'PROCESSING')) {
              const verified = await this.paymentService.verifyPendingPaymentBeforeExpiry(payment);
              if (verified === 'SUCCEEDED' || verified === 'PENDING') {
                continue;
              }
            }

            const released = await this.bookingRepo.expireSingleBookingIfStillPending(candidate.id);
            if (released) {
              expiredIds.push(candidate.id);
            }
          }

          if (expiredIds.length > 0) {
            totalExpired += expiredIds.length;
            await this.clearExpiredHoldKeys(expiredIds);
          }
        }

        if (totalExpired > 0) {
          this.logger?.info({ totalExpired }, 'Released expired seat reservations');
        }

        return totalExpired;
      } catch (err) {
        this.logger?.error({ err }, 'Reservation expiry sweep failed');
        return totalExpired;
      } finally {
        this.inFlightSweep = null;
      }
    })();

    this.inFlightSweep = sweepPromise;
    return sweepPromise;
  }

  private async clearExpiredHoldKeys(bookingIds: string[]): Promise<void> {
    if (!this.redis || typeof this.redis.del !== 'function' || bookingIds.length === 0) {
      return;
    }

    try {
      const keys = bookingIds.map((id) => `${HOLD_KEY_PREFIX}${id}`);
      await this.redis.del(...keys);
    } catch (err) {
      this.logger?.warn(
        { err, count: bookingIds.length },
        'Failed clearing expired Redis hold keys',
      );
    }
  }
}
