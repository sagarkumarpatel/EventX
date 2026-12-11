import {
  OutboxStatus as PrismaOutboxStatus,
  Prisma,
  type PrismaClient,
} from '../../generated/prisma';

export interface OutboxInsertInput {
  aggregateType: 'BOOKING' | 'PAYMENT';
  aggregateId: string;
  eventType: string;
  routingKey: string;
  payload: Record<string, unknown>;
}

export interface ClaimedOutboxEvent {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  routing_key: string;
  payload: Prisma.JsonValue;
  retry_count: number;
}

const CLAIM_VISIBILITY_LEASE_MS = 30_000;

export async function insertOutboxEventTx(
  tx: Prisma.TransactionClient,
  input: OutboxInsertInput,
): Promise<string> {
  const created = await tx.outboxEvent.create({
    data: {
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      eventType: input.eventType,
      routingKey: input.routingKey,
      payload: input.payload as Prisma.InputJsonValue,
      status: PrismaOutboxStatus.PENDING,
    },
    select: { id: true },
  });
  return created.id;
}

export class OutboxRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Claims due PENDING outbox events using FOR UPDATE SKIP LOCKED and advances
   * next_retry_at by a short visibility lease so parallel API instances never
   * double-claim the same batch while avoiding holding DB locks over RabbitMQ I/O.
   */
  public async claimPendingBatch(batchSize = 50): Promise<ClaimedOutboxEvent[]> {
    const safeLimit = Math.max(1, Math.min(batchSize, 200));
    const leaseUntil = new Date(Date.now() + CLAIM_VISIBILITY_LEASE_MS);

    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.$queryRaw<ClaimedOutboxEvent[]>`
        SELECT id, aggregate_type, aggregate_id, event_type, routing_key, payload, retry_count
        FROM outbox_events
        WHERE status = 'PENDING'::"OutboxStatus"
          AND next_retry_at <= NOW()
        ORDER BY created_at ASC
        LIMIT ${safeLimit}
        FOR UPDATE SKIP LOCKED
      `;

      if (claimed.length === 0) {
        return [];
      }

      await tx.outboxEvent.updateMany({
        where: { id: { in: claimed.map((row) => row.id) } },
        data: { nextRetryAt: leaseUntil },
      });

      return claimed;
    });
  }

  public async markPublished(outboxEventId: string): Promise<void> {
    await this.prisma.outboxEvent.updateMany({
      where: {
        id: outboxEventId,
        status: PrismaOutboxStatus.PENDING,
      },
      data: {
        status: PrismaOutboxStatus.PUBLISHED,
        publishedAt: new Date(),
        lastError: null,
      },
    });
  }

  public async markRetryOrFailed(params: {
    outboxEventId: string;
    currentRetryCount: number;
    maxRetries: number;
    baseDelayMs: number;
    errorMessage: string;
  }): Promise<void> {
    const nextCount = params.currentRetryCount + 1;
    const exhausted = nextCount >= params.maxRetries;
    const delayMs = Math.min(60_000, params.baseDelayMs * 2 ** params.currentRetryCount);
    const nextRetryAt = new Date(Date.now() + delayMs);

    await this.prisma.outboxEvent.updateMany({
      where: {
        id: params.outboxEventId,
        status: PrismaOutboxStatus.PENDING,
      },
      data: {
        retryCount: nextCount,
        lastError: params.errorMessage.slice(0, 500),
        ...(exhausted ? { status: PrismaOutboxStatus.FAILED } : { nextRetryAt }),
      },
    });
  }
}
