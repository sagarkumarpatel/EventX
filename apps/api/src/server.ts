import { createApp } from './app';
import { getEnv } from './config/env';
import { createPrismaClient } from './infrastructure/prisma';
import { createInfrastructureReadinessProbes } from './infrastructure/readiness';
import { createRedisClient } from './infrastructure/redis';
import { BookingExpiryWorker } from './modules/bookings/booking-expiry.worker';
import { BookingRepository } from './modules/bookings/booking.repository';
import { createLogger } from './shared/logger';

const SHUTDOWN_TIMEOUT_MS = 10_000;

function bootstrap(): void {
  const env = getEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const prisma = createPrismaClient(env.DATABASE_URL);
  const redis = createRedisClient(env.REDIS_URL, logger);

  const readinessProbes = createInfrastructureReadinessProbes({
    prisma,
    redis,
    rabbitmqUrl: env.RABBITMQ_URL,
    logger,
  });

  const app = createApp({ env, logger, readinessProbes, prisma, redis });

  const bookingRepo = new BookingRepository(prisma);
  const bookingExpiryWorker = new BookingExpiryWorker(
    bookingRepo,
    { sweepIntervalMs: env.HOLD_EXPIRY_SWEEP_INTERVAL_MS },
    redis,
    logger,
  );

  const server = app.listen(env.API_PORT, () => {
    logger.info({ port: env.API_PORT, nodeEnv: env.NODE_ENV }, 'EventX API server started');
    bookingExpiryWorker.start();
  });

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'Shutdown signal received, closing server and dependencies');
    const forceTimer = setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    server.close(async (err) => {
      if (err) {
        logger.error({ err }, 'Error while closing HTTP server');
        clearTimeout(forceTimer);
        process.exit(1);
      }

      try {
        await bookingExpiryWorker.stop();
        await Promise.allSettled([
          prisma.$disconnect(),
          redis.status !== 'wait' ? redis.quit() : Promise.resolve('OK'),
        ]);
      } finally {
        clearTimeout(forceTimer);
      }

      logger.info('Server and infrastructure clients closed cleanly');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap();
