import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import pinoHttp from 'pino-http';
import type { AppEnv } from './config/env';
import type { PrismaClient } from './generated/prisma';
import {
  isRedisCacheBackend,
  RedisCacheService,
  type RedisCacheBackend,
} from './infrastructure/cache';
import { MetricsCollector } from './infrastructure/metrics';
import {
  createAuthenticateMiddleware,
  createOptionalAuthenticateMiddleware,
} from './middleware/authenticate';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler';
import { createRateLimiter, type RedisRateLimitClient } from './middleware/rate-limit';
import { requestIdMiddleware } from './middleware/request-id';
import { AdminController } from './modules/admin/admin.controller';
import { AdminRepository } from './modules/admin/admin.repository';
import { createAdminRouter } from './modules/admin/admin.routes';
import { AdminService } from './modules/admin/admin.service';
import { AnalyticsCacheCoordinator } from './modules/analytics/analytics-cache';
import { AnalyticsController } from './modules/analytics/analytics.controller';
import { AnalyticsRepository } from './modules/analytics/analytics.repository';
import { createAnalyticsRouter } from './modules/analytics/analytics.routes';
import { AnalyticsService } from './modules/analytics/analytics.service';
import { AuthController } from './modules/auth/auth.controller';
import { AuthRepository } from './modules/auth/auth.repository';
import { createAuthRouter } from './modules/auth/auth.routes';
import { AuthService } from './modules/auth/auth.service';
import { BookingController } from './modules/bookings/booking.controller';
import { BookingRepository } from './modules/bookings/booking.repository';
import { createBookingsRouter } from './modules/bookings/booking.routes';
import { BookingService } from './modules/bookings/booking.service';
import type { RedisHoldTracker } from './modules/bookings/booking.types';
import { EventCacheCoordinator } from './modules/events/event-cache';
import { EventController } from './modules/events/event.controller';
import { EventRepository } from './modules/events/event.repository';
import { createEventsRouter } from './modules/events/event.routes';
import { EventService } from './modules/events/event.service';
import { createHealthRouter } from './modules/health/health.routes';
import type { ReadinessProbes } from './modules/health/health.types';
import { InventoryController } from './modules/inventory/inventory.controller';
import { InventoryRepository } from './modules/inventory/inventory.repository';
import { createInventoryRouter } from './modules/inventory/inventory.routes';
import { InventoryService } from './modules/inventory/inventory.service';
import { LogEmailSender } from './modules/notifications/log-email.sender';
import { NotificationController } from './modules/notifications/notification.controller';
import { NotificationRepository } from './modules/notifications/notification.repository';
import { createNotificationsRouter } from './modules/notifications/notification.routes';
import { NotificationService } from './modules/notifications/notification.service';
import { OrganizerApplicationController } from './modules/organizer-applications/organizer-application.controller';
import { OrganizerApplicationRepository } from './modules/organizer-applications/organizer-application.repository';
import { UploadController } from './modules/uploads/upload.controller';
import { createUploadsRouter } from './modules/uploads/upload.routes';
import {
  createAdminOrganizerApplicationsRouter,
  createOrganizerApplicationsRouter,
} from './modules/organizer-applications/organizer-application.routes';
import { OrganizerApplicationService } from './modules/organizer-applications/organizer-application.service';
import type { PaymentProviderAdapter } from './modules/payments/payment-provider.interface';
import { PaymentController } from './modules/payments/payment.controller';
import { PaymentRepository } from './modules/payments/payment.repository';
import {
  createPaymentsRouter,
  createPaymentWebhookRouter,
} from './modules/payments/payment.routes';
import { PaymentService } from './modules/payments/payment.service';
import { ResilientPaymentProvider } from './modules/payments/resilient-payment.provider';
import { SandboxPaymentProvider } from './modules/payments/sandbox-payment.provider';
import { UsersController } from './modules/users/users.controller';
import { UsersRepository } from './modules/users/users.repository';
import { createUsersRouter } from './modules/users/users.routes';
import { UsersService } from './modules/users/users.service';
import { VenueController } from './modules/venues/venue.controller';
import { VenueRepository } from './modules/venues/venue.repository';
import { createVenuesRouter } from './modules/venues/venue.routes';
import { VenueService } from './modules/venues/venue.service';
import { createLogger } from './shared/logger';
import type { CircuitBreaker } from './shared/resilience';

export interface CreateAppOptions {
  env: AppEnv;
  logger?: Logger;
  readinessProbes?: ReadinessProbes;
  prisma?: PrismaClient;
  redis?: RedisRateLimitClient & RedisHoldTracker & Partial<RedisCacheBackend>;
  cacheService?: RedisCacheService;
  paymentProvider?: PaymentProviderAdapter;
  authRateLimitMax?: number;
  apiRateLimitMax?: number;
  isDraining?: () => boolean;
}

const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_AUTH_RATE_LIMIT_MAX = 30;
const API_WRITE_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const DEFAULT_API_WRITE_RATE_LIMIT_MAX = 60;

export function createApp(options: CreateAppOptions): Express {
  const { env, readinessProbes, prisma, redis } = options;
  const logger = options.logger ?? createLogger(env.LOG_LEVEL);
  const isProduction = env.NODE_ENV === 'production';

  const app = express();

  app.disable('x-powered-by');
  if (env.TRUST_PROXY > 0) {
    app.set('trust proxy', env.TRUST_PROXY);
  }
  app.use(requestIdMiddleware);
  app.use((_req, res, next) => {
    res.setHeader('X-Instance-Id', env.INSTANCE_ID);
    next();
  });
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.id,
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
    }),
  );

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
      credentials: true,
    }),
  );
  app.use(compression());
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf;
      },
    }),
  );
  app.use(cookieParser());

  const cacheService =
    options.cacheService ??
    new RedisCacheService(isRedisCacheBackend(redis) ? redis : undefined, logger);
  const eventCache = new EventCacheCoordinator(cacheService, {
    detailTtlSeconds: env.EVENT_CACHE_TTL_SECONDS,
    listTtlSeconds: env.EVENT_LIST_CACHE_TTL_SECONDS,
    popularTtlSeconds: env.POPULAR_EVENTS_CACHE_TTL_SECONDS,
  });

  const circuitBreakers: CircuitBreaker[] = [];
  const metrics = new MetricsCollector({
    instanceId: env.INSTANCE_ID,
    cacheService,
    circuitBreakers,
    isDraining: options.isDraining,
  });
  app.use(metrics.middleware);

  const healthRouter = createHealthRouter(
    readinessProbes,
    cacheService,
    env.INSTANCE_ID,
    circuitBreakers,
    options.isDraining,
  );
  app.use('/', healthRouter);
  app.use('/api/v1', healthRouter);
  app.get('/metrics', metrics.handleMetricsRequest);
  app.get('/api/v1/metrics', metrics.handleMetricsRequest);

  const authenticate = createAuthenticateMiddleware(env.JWT_ACCESS_SECRET);
  const uploadController = new UploadController(env);
  app.use('/api/v1/uploads', createUploadsRouter(uploadController, authenticate));

  if (prisma) {
    const optionalAuthenticate = createOptionalAuthenticateMiddleware(env.JWT_ACCESS_SECRET);
    const authRateLimiter = createRateLimiter({
      windowMs: AUTH_RATE_LIMIT_WINDOW_MS,
      max: options.authRateLimitMax ?? env.AUTH_RATE_LIMIT_MAX ?? DEFAULT_AUTH_RATE_LIMIT_MAX,
      redis,
      logger,
      prefix: 'rl:auth:',
    });
    const apiWriteRateLimiter = createRateLimiter({
      windowMs: API_WRITE_RATE_LIMIT_WINDOW_MS,
      max:
        options.apiRateLimitMax ?? env.API_WRITE_RATE_LIMIT_MAX ?? DEFAULT_API_WRITE_RATE_LIMIT_MAX,
      redis,
      logger,
      prefix: 'rl:write:',
    });

    const authRepo = new AuthRepository(prisma);
    const authService = new AuthService(
      authRepo,
      {
        jwtAccessSecret: env.JWT_ACCESS_SECRET,
        jwtAccessTtl: env.JWT_ACCESS_TTL,
        refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
        bcryptRounds: env.BCRYPT_ROUNDS,
      },
      logger,
    );
    const authController = new AuthController(authService, isProduction);
    app.use('/api/v1/auth', createAuthRouter(authController, authRateLimiter));

    const usersRepo = new UsersRepository(prisma);
    const usersService = new UsersService(usersRepo, env.BCRYPT_ROUNDS);
    const usersController = new UsersController(usersService);
    app.use('/api/v1/users', createUsersRouter(usersController, authenticate));

    const venueRepo = new VenueRepository(prisma);
    const venueService = new VenueService(venueRepo, eventCache);
    const venueController = new VenueController(venueService);
    app.use('/api/v1/venues', createVenuesRouter(venueController, authenticate));

    const inventoryRepo = new InventoryRepository(prisma);
    const inventoryService = new InventoryService(inventoryRepo);
    const inventoryController = new InventoryController(inventoryService);
    app.use(
      '/api/v1/events/:eventId',
      createInventoryRouter(inventoryController, authenticate, optionalAuthenticate),
    );

    const rawPaymentProvider =
      options.paymentProvider ??
      new SandboxPaymentProvider({
        webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
        toleranceSeconds: env.PAYMENT_WEBHOOK_TOLERANCE_SECONDS,
      });
    const paymentProvider = new ResilientPaymentProvider(
      rawPaymentProvider,
      {
        timeoutMs: env.EXTERNAL_CALL_TIMEOUT_MS,
        failureThreshold: env.CIRCUIT_BREAKER_FAILURE_THRESHOLD,
        resetTimeoutMs: env.CIRCUIT_BREAKER_RESET_MS,
      },
      logger,
    );
    circuitBreakers.push(paymentProvider.circuitBreaker);

    const paymentRepo = new PaymentRepository(prisma);
    const paymentService = new PaymentService(paymentRepo, paymentProvider, logger, redis, {
      allowSandboxSimulation: !isProduction && paymentProvider.providerName === 'sandbox',
    });

    const eventRepo = new EventRepository(prisma);
    const eventService = new EventService(
      eventRepo,
      inventoryService,
      eventCache,
      paymentService,
      logger,
    );
    const eventController = new EventController(eventService);
    app.use('/api/v1/events', createEventsRouter(eventController, authenticate));

    const bookingRepo = new BookingRepository(prisma);
    const bookingService = new BookingService(
      bookingRepo,
      { holdTtlSeconds: env.RESERVATION_HOLD_TTL_SECONDS },
      redis,
      logger,
    );
    const bookingController = new BookingController(bookingService);
    app.use(
      '/api/v1/bookings',
      apiWriteRateLimiter,
      createBookingsRouter(bookingController, authenticate),
    );

    const paymentController = new PaymentController(paymentService);
    app.use(
      '/api/v1/payments',
      apiWriteRateLimiter,
      createPaymentsRouter(paymentController, authenticate),
    );
    app.use('/api/v1/webhooks', createPaymentWebhookRouter(paymentController));

    const notificationRepo = new NotificationRepository(prisma);
    const emailSender = new LogEmailSender(logger);
    const notificationService = new NotificationService(notificationRepo, emailSender, logger);
    const notificationController = new NotificationController(notificationService);
    app.use(
      '/api/v1/notifications',
      createNotificationsRouter(notificationController, authenticate),
    );

    const analyticsRepo = new AnalyticsRepository(prisma);
    const analyticsCache = new AnalyticsCacheCoordinator(
      cacheService,
      env.ANALYTICS_CACHE_TTL_SECONDS,
    );
    const analyticsService = new AnalyticsService(analyticsRepo, analyticsCache);
    const analyticsController = new AnalyticsController(analyticsService);
    const analyticsRouter = createAnalyticsRouter(analyticsController, authenticate);
    app.use('/api/v1/analytics', analyticsRouter);
    app.use('/api/v1/admin/reports', analyticsRouter);

    const adminRepo = new AdminRepository(prisma);
    const adminService = new AdminService(adminRepo, eventCache, analyticsCache, paymentService);
    const adminController = new AdminController(adminService, eventService);
    app.use('/api/v1/admin', createAdminRouter(adminController, authenticate));

    const organizerAppRepo = new OrganizerApplicationRepository(prisma);
    const organizerAppService = new OrganizerApplicationService(organizerAppRepo, analyticsCache);
    const organizerAppController = new OrganizerApplicationController(organizerAppService);
    app.use(
      '/api/v1/organizer-applications',
      createOrganizerApplicationsRouter(organizerAppController, authenticate, apiWriteRateLimiter),
    );
    app.use(
      '/api/v1/admin/organizer-applications',
      createAdminOrganizerApplicationsRouter(organizerAppController, authenticate),
    );
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger, isProduction));

  return app;
}
