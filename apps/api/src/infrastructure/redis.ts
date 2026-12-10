import type { DependencyStatus } from '@eventx/shared-types';
import Redis from 'ioredis';
import type { Logger } from 'pino';

export function createRedisClient(redisUrl: string, logger: Logger): Redis {
  const client = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    connectTimeout: 2000,
    retryStrategy: (times) => Math.min(times * 200, 2000),
  });

  client.on('error', (err) => {
    logger.warn({ err }, 'Redis client error');
  });

  return client;
}

export interface RedisPingable {
  status: string;
  connect(): Promise<void>;
  ping(): Promise<string>;
}

export async function checkRedisHealth(
  redis: RedisPingable,
  logger: Logger,
): Promise<DependencyStatus> {
  try {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    const response = await redis.ping();
    return response === 'PONG' ? 'up' : 'down';
  } catch (err) {
    logger.warn({ err }, 'Redis readiness check failed');
    return 'down';
  }
}
