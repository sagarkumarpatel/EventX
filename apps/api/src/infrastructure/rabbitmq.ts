import type { DependencyStatus } from '@eventx/shared-types';
import amqplib, {
  type Channel,
  type ChannelModel,
  type ConfirmChannel,
  type ConsumeMessage,
} from 'amqplib';
import type { Logger } from 'pino';

export const EVENTX_EVENTS_EXCHANGE = 'eventx.events';
export const EVENTX_DLX_EXCHANGE = 'eventx.dlx';
export const NOTIFICATIONS_QUEUE = 'notifications.queue';
export const NOTIFICATIONS_RETRY_QUEUE = 'notifications.retry.queue';
export const NOTIFICATIONS_DLQ = 'notifications.dlq';
export const NOTIFICATIONS_RETRY_ROUTING_KEY = 'notifications.retry';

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

export interface OutboxPublisher {
  publishOutboxEvent(params: {
    id: string;
    eventType: string;
    routingKey: string;
    payload: unknown;
  }): Promise<void>;
}

export interface NotificationsConsumerHandle {
  cancel(): Promise<void>;
  close(): Promise<void>;
}

export interface NotificationConsumerBroker {
  subscribeNotifications(
    onMessage: (msg: ConsumeMessage, channel: Channel) => Promise<void>,
    prefetchCount?: number,
  ): Promise<NotificationsConsumerHandle>;
  sendToRetryQueue(msg: ConsumeMessage, nextRetryCount: number, delayMs?: number): Promise<void>;
}

export interface RabbitMqClientConfig {
  url: string;
  retryDelayMs?: number;
}

export class RabbitMqClient implements OutboxPublisher, NotificationConsumerBroker {
  private connection: ChannelModel | null = null;
  private channel: ConfirmChannel | null = null;
  private connectPromise: Promise<ConfirmChannel> | null = null;
  private topologyAsserted = false;

  constructor(
    private readonly config: RabbitMqClientConfig,
    private readonly logger?: Logger,
  ) {}

  public async ensureChannel(): Promise<ConfirmChannel> {
    if (this.channel) {
      return this.channel;
    }

    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = (async () => {
      try {
        const conn = await amqplib.connect(this.config.url, { timeout: 3000 });
        conn.on('error', (err) => {
          this.logger?.warn({ err }, 'RabbitMQ connection error');
        });
        conn.on('close', () => {
          this.connection = null;
          this.channel = null;
          this.topologyAsserted = false;
        });

        const ch = await conn.createConfirmChannel();
        ch.on('error', (err) => {
          this.logger?.warn({ err }, 'RabbitMQ channel error');
        });
        ch.on('close', () => {
          this.channel = null;
          this.topologyAsserted = false;
        });

        await this.assertTopology(ch);

        this.connection = conn;
        this.channel = ch;
        return ch;
      } finally {
        this.connectPromise = null;
      }
    })();

    return this.connectPromise;
  }

  public async assertTopology(channel: ConfirmChannel): Promise<void> {
    if (this.topologyAsserted) {
      return;
    }

    await channel.assertExchange(EVENTX_EVENTS_EXCHANGE, 'topic', { durable: true });
    await channel.assertExchange(EVENTX_DLX_EXCHANGE, 'direct', { durable: true });

    await channel.assertQueue(NOTIFICATIONS_DLQ, { durable: true });
    await channel.bindQueue(NOTIFICATIONS_DLQ, EVENTX_DLX_EXCHANGE, NOTIFICATIONS_DLQ);

    await channel.assertQueue(NOTIFICATIONS_QUEUE, {
      durable: true,
      arguments: {
        'x-dead-letter-exchange': EVENTX_DLX_EXCHANGE,
        'x-dead-letter-routing-key': NOTIFICATIONS_DLQ,
      },
    });
    await channel.bindQueue(NOTIFICATIONS_QUEUE, EVENTX_EVENTS_EXCHANGE, 'booking.*');
    await channel.bindQueue(NOTIFICATIONS_QUEUE, EVENTX_EVENTS_EXCHANGE, 'payment.*');
    await channel.bindQueue(
      NOTIFICATIONS_QUEUE,
      EVENTX_EVENTS_EXCHANGE,
      NOTIFICATIONS_RETRY_ROUTING_KEY,
    );

    await channel.assertQueue(NOTIFICATIONS_RETRY_QUEUE, {
      durable: true,
      arguments: {
        'x-dead-letter-exchange': EVENTX_EVENTS_EXCHANGE,
        'x-dead-letter-routing-key': NOTIFICATIONS_RETRY_ROUTING_KEY,
      },
    });

    this.topologyAsserted = true;
  }

  public async publishOutboxEvent(params: {
    id: string;
    eventType: string;
    routingKey: string;
    payload: unknown;
  }): Promise<void> {
    const ch = await this.ensureChannel();
    const buffer = Buffer.from(
      JSON.stringify({
        id: params.id,
        eventType: params.eventType,
        payload: params.payload,
      }),
      'utf8',
    );

    await new Promise<void>((resolve, reject) => {
      const ok = ch.publish(
        EVENTX_EVENTS_EXCHANGE,
        params.routingKey,
        buffer,
        {
          persistent: true,
          messageId: params.id,
          type: params.eventType,
          contentType: 'application/json',
          timestamp: Math.floor(Date.now() / 1000),
        },
        (err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        },
      );

      if (!ok) {
        // Backpressure signalled; publish callback still settles after broker confirm
        this.logger?.debug({ outboxId: params.id }, 'RabbitMQ channel write buffer pressurized');
      }
    });
  }

  public async sendToRetryQueue(
    msg: ConsumeMessage,
    nextRetryCount: number,
    delayMs = this.config.retryDelayMs ?? 5_000,
  ): Promise<void> {
    const ch = await this.ensureChannel();
    const existingHeaders = (msg.properties.headers ?? {}) as Record<string, unknown>;

    await new Promise<void>((resolve, reject) => {
      ch.sendToQueue(
        NOTIFICATIONS_RETRY_QUEUE,
        msg.content,
        {
          persistent: true,
          expiration: String(Math.max(50, Math.floor(delayMs))),
          messageId: msg.properties.messageId,
          type: msg.properties.type,
          contentType: msg.properties.contentType ?? 'application/json',
          headers: {
            ...existingHeaders,
            'x-retry-count': nextRetryCount,
          },
        },
        (err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        },
      );
    });
  }

  public async subscribeNotifications(
    onMessage: (msg: ConsumeMessage, channel: Channel) => Promise<void>,
    prefetchCount = 10,
  ): Promise<NotificationsConsumerHandle> {
    await this.ensureChannel();
    if (!this.connection) {
      throw new Error('RabbitMQ connection is unavailable');
    }

    const consumerChannel = await this.connection.createChannel();
    consumerChannel.on('error', (err) => {
      this.logger?.warn({ err }, 'RabbitMQ consumer channel error');
    });

    await consumerChannel.prefetch(Math.max(1, prefetchCount));
    const { consumerTag } = await consumerChannel.consume(
      NOTIFICATIONS_QUEUE,
      (msg) => {
        if (!msg) {
          return;
        }
        void onMessage(msg, consumerChannel);
      },
      { noAck: false },
    );

    return {
      cancel: async () => {
        try {
          await consumerChannel.cancel(consumerTag);
        } catch {
          // Ignore errors when channel/consumer already cancelled
        }
      },
      close: async () => {
        try {
          await consumerChannel.close();
        } catch {
          // Ignore errors when consumer channel already closed
        }
      },
    };
  }

  public async close(): Promise<void> {
    const ch = this.channel;
    const conn = this.connection;
    this.channel = null;
    this.connection = null;
    this.topologyAsserted = false;

    if (ch) {
      try {
        await ch.close();
      } catch {
        // Ignore errors when channel already closed
      }
    }
    if (conn) {
      try {
        await conn.close();
      } catch {
        // Ignore errors when connection already closed
      }
    }
  }
}
