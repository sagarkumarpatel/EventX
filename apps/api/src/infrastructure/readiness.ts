import type { Logger } from 'pino';
import type { PrismaClient } from '../generated/prisma';
import type { ReadinessProbes } from '../modules/health/health.types';
import { checkPostgresHealth } from './prisma';
import { checkRabbitMqHealth } from './rabbitmq';
import { checkRedisHealth, type RedisPingable } from './redis';

export interface InfrastructureProbeDeps {
  prisma: Pick<PrismaClient, '$queryRaw'>;
  redis: RedisPingable;
  rabbitmqUrl: string;
  logger: Logger;
}

export function createInfrastructureReadinessProbes(
  deps: InfrastructureProbeDeps,
): ReadinessProbes {
  return {
    postgres: () => checkPostgresHealth(deps.prisma, deps.logger),
    redis: () => checkRedisHealth(deps.redis, deps.logger),
    rabbitmq: () => checkRabbitMqHealth(deps.rabbitmqUrl, deps.logger),
  };
}
