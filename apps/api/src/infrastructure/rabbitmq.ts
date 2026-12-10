import type { DependencyStatus } from '@eventx/shared-types';
import amqplib from 'amqplib';
import type { Logger } from 'pino';

export interface AmqpConnectionLike {
  close(): Promise<void>;
}

export type AmqpConnectFn = (
  url: string,
  socketOptions?: { timeout?: number },
) => Promise<AmqpConnectionLike>;

export async function checkRabbitMqHealth(
  rabbitmqUrl: string,
  logger: Logger,
  connectFn: AmqpConnectFn = (url, opts) => amqplib.connect(url, opts),
): Promise<DependencyStatus> {
  let connection: AmqpConnectionLike | undefined;
  try {
    connection = await connectFn(rabbitmqUrl, { timeout: 2000 });
    return 'up';
  } catch (err) {
    logger.warn({ err }, 'RabbitMQ readiness check failed');
    return 'down';
  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch {
        // Ignore close errors during health probe teardown
      }
    }
  }
}
