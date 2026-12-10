import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import pinoHttp from 'pino-http';
import type { AppEnv } from './config/env';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler';
import { requestIdMiddleware } from './middleware/request-id';
import { createHealthRouter } from './modules/health/health.routes';
import type { ReadinessProbes } from './modules/health/health.types';
import { createLogger } from './shared/logger';

export interface CreateAppOptions {
  env: AppEnv;
  logger?: Logger;
  readinessProbes?: ReadinessProbes;
}

export function createApp(options: CreateAppOptions): Express {
  const { env, readinessProbes } = options;
  const logger = options.logger ?? createLogger(env.LOG_LEVEL);

  const app = express();

  app.disable('x-powered-by');
  app.use(requestIdMiddleware);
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
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  const healthRouter = createHealthRouter(readinessProbes);
  app.use('/', healthRouter);
  app.use('/api/v1', healthRouter);

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger, env.NODE_ENV === 'production'));

  return app;
}
