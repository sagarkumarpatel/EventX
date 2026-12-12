import crypto from 'node:crypto';
import type { Logger } from 'pino';
import type { RetentionRepository } from './retention.repository';

export interface RetentionLockClient {
  status?: string;
  set?: (
    key: string,
    value: string,
    mode: 'PX',
    durationMs: number,
    condition: 'NX',
  ) => Promise<string | null>;
  del?: (...keys: string[]) => Promise<number>;
}

export interface RetentionCleanupWorkerConfig {
  retentionDays?: number;
  batchSize?: number;
  maxBatchesPerRun?: number;
  targetHourUtc?: number;
  targetMinuteUtc?: number;
  lockTtlMs?: number;
}

export interface RetentionCleanupResult {
  skipped: boolean;
  cutoffUtc: Date | null;
  deletedAuditLogs: number;
  deletedNotifications: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const RETENTION_LOCK_KEY = 'retention:cleanup:daily-lock';

export function computeDelayUntilNextUtcRun(
  now: Date,
  targetHourUtc = 2,
  targetMinuteUtc = 0,
): number {
  const next = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      targetHourUtc,
      targetMinuteUtc,
      0,
      0,
    ),
  );

  if (next.getTime() <= now.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }

  return Math.max(1, next.getTime() - now.getTime());
}

export class RetentionCleanupWorker {
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private inFlightRun: Promise<RetentionCleanupResult> | null = null;

  constructor(
    private readonly retentionRepo: RetentionRepository,
    private readonly config: RetentionCleanupWorkerConfig = {},
    private readonly redis?: RetentionLockClient,
    private readonly logger?: Logger,
  ) {}

  public start(): void {
    if (this.timer) {
      return;
    }

    this.stopped = false;
    this.scheduleNextRun();

    const targetHourUtc = this.config.targetHourUtc ?? 2;
    const targetMinuteUtc = this.config.targetMinuteUtc ?? 0;
    this.logger?.info(
      {
        targetHourUtc,
        targetMinuteUtc,
        retentionDays: this.config.retentionDays ?? 30,
        batchSize: this.config.batchSize ?? 500,
      },
      'Started daily UTC retention cleanup worker',
    );
  }

  public async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (this.inFlightRun) {
      await this.inFlightRun;
    }
  }

  private scheduleNextRun(): void {
    if (this.stopped) {
      return;
    }

    const delayMs = computeDelayUntilNextUtcRun(
      new Date(),
      this.config.targetHourUtc ?? 2,
      this.config.targetMinuteUtc ?? 0,
    );

    this.timer = setTimeout(() => {
      this.timer = null;
      void this.runOnce().finally(() => {
        if (!this.stopped) {
          this.scheduleNextRun();
        }
      });
    }, delayMs);
    this.timer.unref();
  }

  private async tryAcquireDistributedLock(lockToken: string): Promise<boolean> {
    if (!this.redis || this.redis.status !== 'ready' || typeof this.redis.set !== 'function') {
      return true;
    }

    try {
      const ttlMs = this.config.lockTtlMs ?? 15 * 60 * 1000;
      const result = await this.redis.set(RETENTION_LOCK_KEY, lockToken, 'PX', ttlMs, 'NX');
      return result === 'OK';
    } catch (err) {
      this.logger?.warn(
        { err },
        'Redis lock check failed for retention cleanup; proceeding locally',
      );
      return true;
    }
  }

  private async releaseDistributedLock(): Promise<void> {
    if (!this.redis || this.redis.status !== 'ready' || typeof this.redis.del !== 'function') {
      return;
    }

    try {
      await this.redis.del(RETENTION_LOCK_KEY);
    } catch {
      // Lock expires via TTL if Redis is temporarily unavailable
    }
  }

  public async runOnce(): Promise<RetentionCleanupResult> {
    if (this.inFlightRun) {
      return {
        skipped: true,
        cutoffUtc: null,
        deletedAuditLogs: 0,
        deletedNotifications: 0,
      };
    }

    const retentionDays = this.config.retentionDays ?? 30;
    const batchSize = this.config.batchSize ?? 500;
    const maxBatches = this.config.maxBatchesPerRun ?? 200;
    const lockToken = crypto.randomUUID();

    const runPromise = (async (): Promise<RetentionCleanupResult> => {
      let deletedAuditLogs = 0;
      let deletedNotifications = 0;
      let cutoffUtc: Date | null = null;
      let lockAcquired = false;

      try {
        lockAcquired = await this.tryAcquireDistributedLock(lockToken);
        if (!lockAcquired) {
          this.logger?.info('Skipped retention cleanup; another instance holds the daily lock');
          return {
            skipped: true,
            cutoffUtc: null,
            deletedAuditLogs: 0,
            deletedNotifications: 0,
          };
        }

        const utcNow = await this.retentionRepo.getDatabaseUtcNow();
        cutoffUtc = new Date(utcNow.getTime() - retentionDays * MS_PER_DAY);

        for (let batch = 0; batch < maxBatches; batch += 1) {
          const deleted = await this.retentionRepo.deleteExpiredAuditLogsBatch(
            cutoffUtc,
            batchSize,
          );
          deletedAuditLogs += deleted;
          if (deleted < batchSize) {
            break;
          }
        }

        for (let batch = 0; batch < maxBatches; batch += 1) {
          const deleted = await this.retentionRepo.deleteExpiredNotificationsBatch(
            cutoffUtc,
            batchSize,
          );
          deletedNotifications += deleted;
          if (deleted < batchSize) {
            break;
          }
        }

        this.logger?.info(
          {
            cutoffUtc: cutoffUtc.toISOString(),
            retentionDays,
            deletedAuditLogs,
            deletedNotifications,
          },
          'Completed retention cleanup run',
        );

        return {
          skipped: false,
          cutoffUtc,
          deletedAuditLogs,
          deletedNotifications,
        };
      } catch (err) {
        this.logger?.error(
          {
            err,
            cutoffUtc: cutoffUtc?.toISOString() ?? null,
            deletedAuditLogs,
            deletedNotifications,
          },
          'Retention cleanup run failed',
        );
        return {
          skipped: false,
          cutoffUtc,
          deletedAuditLogs,
          deletedNotifications,
        };
      } finally {
        if (lockAcquired) {
          await this.releaseDistributedLock();
        }
        this.inFlightRun = null;
      }
    })();

    this.inFlightRun = runPromise;
    return runPromise;
  }
}
