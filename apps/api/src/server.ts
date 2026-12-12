import { createApp } from './app';
import { getEnv } from './config/env';
import { createPrismaClient } from './infrastructure/prisma';
import { createInfrastructureReadinessProbes } from './infrastructure/readiness';
import { RabbitMqClient } from './infrastructure/rabbitmq';
import { createRedisClient } from './infrastructure/redis';
import { BookingExpiryWorker } from './modules/bookings/booking-expiry.worker';
import { BookingRepository } from './modules/bookings/booking.repository';
import { PaymentRepository } from './modules/payments/payment.repository';
import { PaymentService } from './modules/payments/payment.service';
import { ResilientPaymentProvider } from './modules/payments/resilient-payment.provider';
import { SandboxPaymentProvider } from './modules/payments/sandbox-payment.provider';
import { OutboxRelayWorker } from './modules/notifications/outbox-relay.worker';
import { OutboxRepository } from './modules/notifications/outbox.repository';
import { LogEmailSender } from './modules/notifications/log-email.sender';
import { NotificationConsumerWorker } from './modules/notifications/notification-consumer.worker';
import { NotificationRepository } from './modules/notifications/notification.repository';
import { NotificationService } from './modules/notifications/notification.service';
import { RetentionCleanupWorker } from './modules/retention/retention-cleanup.worker';
import { RetentionRepository } from './modules/retention/retention.repository';
import { createLogger } from './shared/logger';

const SHUTDOWN_TIMEOUT_MS = 10_000;

function bootstrap(): void {
  const env = getEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const prisma = createPrismaClient(env.DATABASE_URL, {
    connectionLimit: env.DB_CONNECTION_LIMIT,
    poolTimeoutSeconds: env.DB_POOL_TIMEOUT_SECONDS,
  });
  const redis = createRedisClient(env.REDIS_URL, logger);

  const readinessProbes = createInfrastructureReadinessProbes({
    prisma,
    redis,
    rabbitmqUrl: env.RABBITMQ_URL,
    logger,
  });

  let draining = false;

  const app = createApp({
    env,
    logger,
    readinessProbes,
    prisma,
    redis,
    isDraining: () => draining,
  });

  const paymentProvider = new ResilientPaymentProvider(
    new SandboxPaymentProvider({
      webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
      toleranceSeconds: env.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
    }),
    {
      timeoutMs: env.EXTERNAL_CALL_TIMEOUT_MS,
      failureThreshold: env.CIRCUIT_BREAKER_FAILURE_THRESHOLD,
      resetTimeoutMs: env.CIRCUIT_BREAKER_RESET_MS,
    },
    logger,
  );
  const paymentRepo = new PaymentRepository(prisma);
  const paymentService = new PaymentService(paymentRepo, paymentProvider, logger, redis, {
    allowSandboxSimulation: env.NODE_ENV !== 'production',
  });

  const bookingRepo = new BookingRepository(prisma);
  const bookingExpiryWorker = new BookingExpiryWorker(
    bookingRepo,
    { sweepIntervalMs: env.HOLD_EXPIRY_SWEEP_INTERVAL_MS },
    redis,
    logger,
    paymentService,
  );

  const retentionRepo = new RetentionRepository(prisma);
  const retentionCleanupWorker = new RetentionCleanupWorker(
    retentionRepo,
    {
      retentionDays: 30,
      batchSize: 500,
      targetHourUtc: 2,
      targetMinuteUtc: 0,
    },
    redis,
    logger,
  );

  const rabbitClient = new RabbitMqClient(
    { url: env.RABBITMQ_URL, retryDelayMs: env.NOTIFICATION_RETRY_DELAY_MS },
    logger,
  );
  const outboxRepo = new OutboxRepository(prisma);
  const outboxRelayWorker = new OutboxRelayWorker(
    outboxRepo,
    rabbitClient,
    {
      pollIntervalMs: env.OUTBOX_POLL_INTERVAL_MS,
      baseRetryDelayMs: env.NOTIFICATION_RETRY_DELAY_MS,
    },
    logger,
  );

  const notificationRepo = new NotificationRepository(prisma);
  const emailSender = new LogEmailSender(logger);
  const notificationService = new NotificationService(notificationRepo, emailSender, logger);
  const notificationConsumerWorker = new NotificationConsumerWorker(
    rabbitClient,
    notificationService,
    {
      maxRetries: env.NOTIFICATION_MAX_RETRIES,
      retryDelayMs: env.NOTIFICATION_RETRY_DELAY_MS,
    },
    logger,
  );

  const server = app.listen(env.API_PORT, () => {
    logger.info({ port: env.API_PORT, nodeEnv: env.NODE_ENV }, 'EventX API server started');
    bookingExpiryWorker.start();
    retentionCleanupWorker.start();
    outboxRelayWorker.start();
    void notificationConsumerWorker.start();
  });

  const shutdown = (signal: string): void => {
    if (draining) {
      return;
    }
    draining = true;

    logger.info(
      { signal },
      'Shutdown signal received, entering draining state and closing dependencies',
    );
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
        await Promise.allSettled([
          bookingExpiryWorker.stop(),
          retentionCleanupWorker.stop(),
          outboxRelayWorker.stop(),
          notificationConsumerWorker.stop(),
        ]);
        await Promise.allSettled([
          rabbitClient.close(),
          prisma.$disconnect(),
          redis.status !== 'wait' ? redis.quit() : Promise.resolve('OK'),
        ]);
      } finally {
        clearTimeout(forceTimer);
      }

      logger.info('Server and infrastructure clients closed cleanly');
      process.exit(0);
    });
    server.closeIdleConnections?.();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap();
