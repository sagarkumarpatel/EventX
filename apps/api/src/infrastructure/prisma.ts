import type { DependencyStatus } from '@eventx/shared-types';
import type { Logger } from 'pino';
import { PrismaClient } from '../generated/prisma';

export function createPrismaClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    datasources: {
      db: {
        url: databaseUrl,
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
