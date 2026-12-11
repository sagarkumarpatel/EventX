import type { Logger } from 'pino';
import type { OutboxPublisher } from '../../infrastructure/rabbitmq';
import type { OutboxRepository } from './outbox.repository';

export interface OutboxRelayWorkerConfig {
  pollIntervalMs: number;
  batchSize?: number;
  maxRetries?: number;
  baseRetryDelayMs?: number;
}

export class OutboxRelayWorker {
  private timer: NodeJS.Timeout | null = null;
  private inFlightRun: Promise<number> | null = null;

  constructor(
    private readonly outboxRepo: OutboxRepository,
    private readonly publisher: OutboxPublisher,
    private readonly config: OutboxRelayWorkerConfig,
    private readonly logger?: Logger,
  ) {}

  public start(): void {
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.runOnce();
    }, this.config.pollIntervalMs);
    this.timer.unref();

    this.logger?.info(
      { pollIntervalMs: this.config.pollIntervalMs },
      'Started transactional outbox relay worker',
    );
  }

  public async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    if (this.inFlightRun) {
      await this.inFlightRun;
    }
  }

  public async runOnce(): Promise<number> {
    if (this.inFlightRun) {
      return 0;
    }

    const batchSize = this.config.batchSize ?? 50;
    const maxRetries = this.config.maxRetries ?? 5;
    const baseRetryDelayMs = this.config.baseRetryDelayMs ?? 1_000;

    const runPromise = (async (): Promise<number> => {
      let publishedCount = 0;

      try {
        const claimed = await this.outboxRepo.claimPendingBatch(batchSize);
        for (const event of claimed) {
          try {
            await this.publisher.publishOutboxEvent({
              id: event.id,
              eventType: event.event_type,
              routingKey: event.routing_key,
              payload: event.payload,
            });
            await this.outboxRepo.markPublished(event.id);
            publishedCount += 1;
          } catch (err) {
            const errorMessage =
              err instanceof Error ? err.message : 'Failed publishing outbox event to broker';
            this.logger?.warn(
              { err, outboxEventId: event.id, eventType: event.event_type },
              'Outbox publish failed; scheduling retry',
            );
            await this.outboxRepo.markRetryOrFailed({
              outboxEventId: event.id,
              currentRetryCount: event.retry_count,
              maxRetries,
              baseDelayMs: baseRetryDelayMs,
              errorMessage,
            });
          }
        }

        return publishedCount;
      } catch (err) {
        this.logger?.error({ err }, 'Outbox relay cycle failed');
        return publishedCount;
      } finally {
        this.inFlightRun = null;
      }
    })();

    this.inFlightRun = runPromise;
    return runPromise;
  }
}
