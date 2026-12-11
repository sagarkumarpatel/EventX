import type { Channel, ConsumeMessage } from 'amqplib';
import type { Logger } from 'pino';
import type {
  NotificationConsumerBroker,
  NotificationsConsumerHandle,
} from '../../infrastructure/rabbitmq';
import { NotificationDeliveryAttemptError, type NotificationService } from './notification.service';
import { NonRetryableNotificationError } from './notification.types';

export interface NotificationConsumerWorkerConfig {
  maxRetries: number;
  retryDelayMs: number;
  prefetchCount?: number;
  reconnectIntervalMs?: number;
}

export class NotificationConsumerWorker {
  private handle: NotificationsConsumerHandle | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private readonly inFlight = new Set<Promise<void>>();
  private stopped = false;

  constructor(
    private readonly broker: NotificationConsumerBroker,
    private readonly notificationService: NotificationService,
    private readonly config: NotificationConsumerWorkerConfig,
    private readonly logger?: Logger,
  ) {}

  public async start(): Promise<void> {
    this.stopped = false;
    if (this.handle) {
      return;
    }

    try {
      this.handle = await this.broker.subscribeNotifications(
        (msg, channel) => this.trackMessage(msg, channel),
        this.config.prefetchCount ?? 10,
      );
      this.logger?.info(
        { maxRetries: this.config.maxRetries, retryDelayMs: this.config.retryDelayMs },
        'Started RabbitMQ notification consumer worker',
      );
    } catch (err) {
      this.logger?.warn(
        { err },
        'Failed to start RabbitMQ notification consumer; scheduling reconnect',
      );
      this.scheduleReconnect();
    }
  }

  public async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const activeHandle = this.handle;
    this.handle = null;
    if (activeHandle) {
      await activeHandle.cancel();
    }

    if (this.inFlight.size > 0) {
      await Promise.allSettled([...this.inFlight]);
    }

    if (activeHandle) {
      await activeHandle.close();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) {
      return;
    }

    const delayMs = this.config.reconnectIntervalMs ?? 5_000;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) {
        void this.start();
      }
    }, delayMs);
    this.reconnectTimer.unref();
  }

  private trackMessage(msg: ConsumeMessage, channel: Channel): Promise<void> {
    const task = this.handleMessage(msg, channel).finally(() => {
      this.inFlight.delete(task);
    });
    this.inFlight.add(task);
    return task;
  }

  private async handleMessage(msg: ConsumeMessage, channel: Channel): Promise<void> {
    const rawRetryCount = msg.properties.headers?.['x-retry-count'];
    const currentRetryCount =
      typeof rawRetryCount === 'number' && Number.isFinite(rawRetryCount) && rawRetryCount >= 0
        ? Math.floor(rawRetryCount)
        : 0;

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(msg.content.toString('utf8'));
    } catch (err) {
      this.logger?.warn({ err }, 'Malformed JSON in notification message; routing to DLQ');
      try {
        channel.nack(msg, false, false);
      } catch {
        // Ignore nack error if channel closed during shutdown
      }
      return;
    }

    try {
      const result = await this.notificationService.processDomainEvent({
        rawMessage: parsedBody,
        isRetryDelivery: currentRetryCount > 0,
        isRedelivered: msg.fields.redelivered,
      });

      if (result.status === 'DEFERRED_IN_FLIGHT') {
        await this.broker.sendToRetryQueue(
          msg,
          currentRetryCount,
          Math.min(this.config.retryDelayMs, 250),
        );
      }

      try {
        channel.ack(msg);
      } catch {
        // Ignore ack error if channel closed during shutdown
      }
    } catch (err) {
      const cause = err instanceof NotificationDeliveryAttemptError ? err.causeError : err;
      const notificationId =
        err instanceof NotificationDeliveryAttemptError ? err.notificationId : null;
      const errorMessage = cause instanceof Error ? cause.message : 'Notification delivery failed';
      const nonRetryable = cause instanceof NonRetryableNotificationError;
      const nextRetryCount = currentRetryCount + 1;

      if (nonRetryable || nextRetryCount > this.config.maxRetries) {
        this.logger?.error(
          { err: cause, notificationId, currentRetryCount, maxRetries: this.config.maxRetries },
          'Notification delivery failed permanently; routing message to DLQ',
        );
        if (notificationId) {
          await this.notificationService.recordFailure({
            notificationId,
            errorMessage,
            terminal: true,
          });
        }
        try {
          channel.nack(msg, false, false);
        } catch {
          // Ignore nack error if channel closed during shutdown
        }
        return;
      }

      this.logger?.warn(
        { err: cause, notificationId, nextRetryCount, maxRetries: this.config.maxRetries },
        'Notification delivery failed; requeuing to retry queue',
      );
      if (notificationId) {
        await this.notificationService.recordFailure({
          notificationId,
          errorMessage,
          terminal: false,
        });
      }

      try {
        await this.broker.sendToRetryQueue(msg, nextRetryCount, this.config.retryDelayMs);
        channel.ack(msg);
      } catch (retryErr) {
        this.logger?.error(
          { err: retryErr, notificationId },
          'Failed to publish notification retry; leaving unacked for broker redelivery',
        );
      }
    }
  }
}
