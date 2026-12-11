import type { DependencyStatus } from '@eventx/shared-types';
import type { Logger } from 'pino';
import { PrismaClient } from '../generated/prisma';

export interface DbPoolOptions {
  connectionLimit?: number;
  poolTimeoutSeconds?: number;
}

export function buildPooledDatabaseUrl(databaseUrl: string, options: DbPoolOptions = {}): string {
  const url = new URL(databaseUrl);
  const connectionLimit = options.connectionLimit ?? 15;
  const poolTimeoutSeconds = options.poolTimeoutSeconds ?? 10;

  if (!url.searchParams.has('connection_limit')) {
    url.searchParams.set('connection_limit', String(connectionLimit));
  }
  if (!url.searchParams.has('pool_timeout')) {
    url.searchParams.set('pool_timeout', String(poolTimeoutSeconds));
  }

  return url.toString();
}

export function createPrismaClient(databaseUrl: string, options: DbPoolOptions = {}): PrismaClient {
  const pooledUrl = buildPooledDatabaseUrl(databaseUrl, options);
  return new PrismaClient({
    datasources: {
      db: {
        url: pooledUrl,
      },
    },
    log: ['warn', 'error'],
  });
}

export async function checkPostgresHealth(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  logger: Logger,
): Promise<DependencyStatus> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return 'up';
  } catch (err) {
    logger.warn({ err }, 'PostgreSQL readiness check failed');
    return 'down';
  }
}
