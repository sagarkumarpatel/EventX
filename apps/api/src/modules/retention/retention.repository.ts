import { Prisma, type PrismaClient } from '../../generated/prisma';

/**
 * Financial, payment, and refund audit trail actions retained for legal/compliance
 * obligations beyond the rolling 30-day operational audit log window.
 */
export const PROTECTED_AUDIT_LOG_ACTIONS = [
  'PAYMENT_REFUNDED',
  'PAYMENT_REFUND_FAILED',
  'LATE_PAYMENT_AUTO_REFUNDED',
  'LATE_PAYMENT_RECOVERED',
] as const;

export class RetentionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async getDatabaseUtcNow(): Promise<Date> {
    const rows = await this.prisma.$queryRaw<Array<{ now: Date }>>`SELECT NOW() AS now`;
    return rows[0]?.now ?? new Date();
  }

  public async deleteExpiredAuditLogsBatch(cutoffUtc: Date, batchSize: number): Promise<number> {
    if (batchSize <= 0) {
      return 0;
    }

    const affected = await this.prisma.$executeRaw`
      DELETE FROM "audit_logs"
      WHERE id IN (
        SELECT id
        FROM "audit_logs"
        WHERE created_at < ${cutoffUtc}
          AND action NOT IN (${Prisma.join(PROTECTED_AUDIT_LOG_ACTIONS)})
        ORDER BY created_at ASC
        LIMIT ${batchSize}
      )
    `;

    return Number(affected);
  }

  public async deleteExpiredNotificationsBatch(
    cutoffUtc: Date,
    batchSize: number,
  ): Promise<number> {
    if (batchSize <= 0) {
      return 0;
    }

    const affected = await this.prisma.$executeRaw`
      DELETE FROM "notifications"
      WHERE id IN (
        SELECT id
        FROM "notifications"
        WHERE created_at < ${cutoffUtc}
        ORDER BY created_at ASC
        LIMIT ${batchSize}
      )
    `;

    return Number(affected);
  }
}
