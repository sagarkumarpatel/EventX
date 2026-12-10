import { createApp } from './app';
import { getEnv } from './config/env';
import { createLogger } from './shared/logger';

const SHUTDOWN_TIMEOUT_MS = 10_000;

function bootstrap(): void {
  const env = getEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const app = createApp({ env, logger });

  const server = app.listen(env.API_PORT, () => {
    logger.info({ port: env.API_PORT, nodeEnv: env.NODE_ENV }, 'EventX API server started');
  });

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'Shutdown signal received, closing HTTP server');
    const forceTimer = setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    server.close((err) => {
      clearTimeout(forceTimer);
      if (err) {
        logger.error({ err }, 'Error while closing HTTP server');
        process.exit(1);
      }
      logger.info('HTTP server closed cleanly');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap();
