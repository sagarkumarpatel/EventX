import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { HealthService } from '../modules/health/health.service';
import { checkPostgresHealth } from './prisma';
import { checkRabbitMqHealth } from './rabbitmq';
import { checkRedisHealth } from './redis';

const silentLogger = pino({ level: 'silent' });

describe('infrastructure readiness probes', () => {
  it('returns up when Postgres query succeeds and down when it throws', async () => {
    const okPrisma = { $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]) };
    const badPrisma = { $queryRaw: vi.fn().mockRejectedValue(new Error('connection refused')) };

    await expect(checkPostgresHealth(okPrisma, silentLogger)).resolves.toBe('up');
    await expect(checkPostgresHealth(badPrisma, silentLogger)).resolves.toBe('down');
  });

  it('returns up when Redis responds PONG and down when ping fails', async () => {
    const okRedis = {
      status: 'wait',
      connect: vi.fn().mockResolvedValue(undefined),
      ping: vi.fn().mockResolvedValue('PONG'),
    };
    const badRedis = {
      status: 'ready',
      connect: vi.fn(),
      ping: vi.fn().mockRejectedValue(new Error('ETIMEDOUT')),
    };

    await expect(checkRedisHealth(okRedis, silentLogger)).resolves.toBe('up');
    expect(okRedis.connect).toHaveBeenCalledTimes(1);
    await expect(checkRedisHealth(badRedis, silentLogger)).resolves.toBe('down');
  });

  it('returns up and closes connection when RabbitMQ connects, and down on error', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const okConnect = vi.fn().mockResolvedValue({ close });
    const badConnect = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(
      checkRabbitMqHealth('amqp://localhost:5672', silentLogger, okConnect),
    ).resolves.toBe('up');
    expect(close).toHaveBeenCalledTimes(1);

    await expect(
      checkRabbitMqHealth('amqp://localhost:5672', silentLogger, badConnect),
    ).resolves.toBe('down');
  });

  it('transitions HealthService.getReadiness to draining when graceful shutdown starts', async () => {
    let draining = false;
    const service = new HealthService(
      {
        postgres: async () => 'up',
        redis: async () => 'up',
        rabbitmq: async () => 'up',
      },
      'api-drain-test',
      () => draining,
    );

    const healthy = await service.getReadiness();
    expect(healthy.status).toBe('ok');

    draining = true;
    const drainingState = await service.getReadiness();
    expect(drainingState.status).toBe('draining');
  });
});
