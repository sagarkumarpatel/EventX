import {
  BookingStatus,
  EventStatus,
  PaymentStatus,
  UserRole,
  type AnalyticsOverviewDto,
  type BookingTrendPointDto,
  type CurrencyRevenueSummaryDto,
  type EventPerformanceItemDto,
  type PaginationMeta,
  type PaymentStatusSummaryDto,
} from '@eventx/shared-types';
import {
  Prisma,
  type BookingStatus as PrismaBookingStatus,
  type EventStatus as PrismaEventStatus,
  type PaymentStatus as PrismaPaymentStatus,
  type PrismaClient,
  type SeatStatus as PrismaSeatStatus,
  type UserRole as PrismaUserRole,
} from '../../generated/prisma';
import type { AnalyticsFilters, EventPerformanceFilters } from './analytics.types';

interface UserCountRow {
  role: PrismaUserRole;
  is_active: boolean;
  count: number;
}

interface EventCountRow {
  status: PrismaEventStatus;
  count: number;
}

interface BookingCountRow {
  status: PrismaBookingStatus;
  count: number;
}

interface PaymentAggRow {
  status: PrismaPaymentStatus;
  currency: string;
  count: number;
  total_amount_minor: bigint;
  refunded_minor: bigint;
}

interface BookingTrendRow {
  day: string;
  status: PrismaBookingStatus;
  count: number;
}

interface PaymentTrendRow {
  day: string;
  status: PrismaPaymentStatus;
  total_amount_minor: bigint;
  refunded_minor: bigint;
}

interface EventBaseRow {
  id: string;
  title: string;
  slug: string;
  category: string;
  status: PrismaEventStatus;
  starts_at: Date;
  ends_at: Date;
}

interface EventSeatCountRow {
  event_id: string;
  status: PrismaSeatStatus;
  count: number;
}

interface EventBookingCountRow {
  event_id: string;
  status: PrismaBookingStatus;
  count: number;
}

interface EventPaymentAggRow {
  event_id: string;
  status: PrismaPaymentStatus;
  currency: string;
  total_amount_minor: bigint;
  refunded_minor: bigint;
}

function buildSqlAnd(clauses: Prisma.Sql[]): Prisma.Sql {
  if (clauses.length === 0) {
    return Prisma.sql`TRUE`;
  }
  return Prisma.join(clauses, ' AND ');
}

function buildBookingWhereClauses(filters: AnalyticsFilters, alias = 'b'): Prisma.Sql[] {
  const colEvent = Prisma.raw(`${alias}.event_id`);
  const colCreated = Prisma.raw(`${alias}.created_at`);
  const clauses: Prisma.Sql[] = [];

  if (filters.eventId) {
    clauses.push(Prisma.sql`${colEvent} = ${filters.eventId}::uuid`);
  }
  if (filters.from) {
    clauses.push(Prisma.sql`${colCreated} >= ${filters.from}`);
  }
  if (filters.to) {
    clauses.push(Prisma.sql`${colCreated} <= ${filters.to}`);
  }
  return clauses;
}

function buildPaymentWhereClauses(filters: AnalyticsFilters): Prisma.Sql[] {
  const clauses: Prisma.Sql[] = [];
  if (filters.eventId) {
    clauses.push(Prisma.sql`b.event_id = ${filters.eventId}::uuid`);
  }
  if (filters.from) {
    clauses.push(Prisma.sql`p.created_at >= ${filters.from}`);
  }
  if (filters.to) {
    clauses.push(Prisma.sql`p.created_at <= ${filters.to}`);
  }
  return clauses;
}

export class AnalyticsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async fetchOverview(filters: AnalyticsFilters): Promise<AnalyticsOverviewDto> {
    const bookingWhere = buildSqlAnd(buildBookingWhereClauses(filters, 'b'));
    const paymentWhere = buildSqlAnd(buildPaymentWhereClauses(filters));
    const eventWhere = filters.eventId
      ? Prisma.sql`id = ${filters.eventId}::uuid`
      : Prisma.sql`TRUE`;
    const confirmedSeatWhere = buildSqlAnd([
      Prisma.sql`b.status = 'CONFIRMED'::"BookingStatus"`,
      ...buildBookingWhereClauses(filters, 'b'),
    ]);

    const [userRows, eventRows, bookingRows, confirmedSeatRows, paymentRows] = await Promise.all([
      this.prisma.$queryRaw<UserCountRow[]>`
        SELECT role, is_active, COUNT(*)::int AS count
        FROM users
        GROUP BY role, is_active
      `,
      this.prisma.$queryRaw<EventCountRow[]>`
        SELECT status, COUNT(*)::int AS count
        FROM events
        WHERE ${eventWhere}
        GROUP BY status
      `,
      this.prisma.$queryRaw<BookingCountRow[]>`
        SELECT b.status, COUNT(*)::int AS count
        FROM bookings b
        WHERE ${bookingWhere}
        GROUP BY b.status
      `,
      this.prisma.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(bi.id)::int AS count
        FROM booking_items bi
        INNER JOIN bookings b ON b.id = bi.booking_id
        WHERE ${confirmedSeatWhere}
      `,
      this.prisma.$queryRaw<PaymentAggRow[]>`
        SELECT
          p.status,
          p.currency,
          COUNT(*)::int AS count,
          COALESCE(SUM(p.amount_minor), 0)::bigint AS total_amount_minor,
          COALESCE(SUM(p.refunded_minor), 0)::bigint AS refunded_minor
        FROM payments p
        INNER JOIN bookings b ON b.id = p.booking_id
        WHERE ${paymentWhere}
        GROUP BY p.status, p.currency
      `,
    ]);

    const usersByRole: Record<UserRole, number> = {
      [UserRole.CUSTOMER]: 0,
      [UserRole.ORGANIZER]: 0,
      [UserRole.ADMIN]: 0,
    };
    let activeUsers = 0;
    let inactiveUsers = 0;
    for (const row of userRows) {
      const role = row.role as unknown as UserRole;
      usersByRole[role] = (usersByRole[role] ?? 0) + row.count;
      if (row.is_active) {
        activeUsers += row.count;
      } else {
        inactiveUsers += row.count;
      }
    }

    const eventsByStatus: Record<EventStatus, number> = {
      [EventStatus.DRAFT]: 0,
      [EventStatus.PUBLISHED]: 0,
      [EventStatus.CANCELLED]: 0,
    };
    let totalEvents = 0;
    for (const row of eventRows) {
      const status = row.status as unknown as EventStatus;
      eventsByStatus[status] = (eventsByStatus[status] ?? 0) + row.count;
      totalEvents += row.count;
    }

    const bookingsByStatus: Record<BookingStatus, number> = {
      [BookingStatus.PENDING_PAYMENT]: 0,
      [BookingStatus.CONFIRMED]: 0,
      [BookingStatus.REFUND_PENDING]: 0,
      [BookingStatus.CANCELLED]: 0,
      [BookingStatus.EXPIRED]: 0,
    };
    let totalBookings = 0;
    for (const row of bookingRows) {
      const status = row.status as unknown as BookingStatus;
      bookingsByStatus[status] = (bookingsByStatus[status] ?? 0) + row.count;
      totalBookings += row.count;
    }

    const statusMap = new Map<PaymentStatus, PaymentStatusSummaryDto>();
    for (const status of Object.values(PaymentStatus)) {
      statusMap.set(status, {
        status,
        count: 0,
        totalAmountMinor: 0,
        refundedMinor: 0,
      });
    }

    const currencyMap = new Map<string, CurrencyRevenueSummaryDto>();
    let grossRevenueMinor = 0;
    let refundedMinor = 0;
    let succeededCount = 0;
    let failedCount = 0;
    let refundedCount = 0;

    for (const row of paymentRows) {
      const status = row.status as unknown as PaymentStatus;
      const amount = Number(row.total_amount_minor);
      const refunded = Number(row.refunded_minor);

      const statusEntry = statusMap.get(status);
      if (statusEntry) {
        statusEntry.count += row.count;
        statusEntry.totalAmountMinor += amount;
        statusEntry.refundedMinor += refunded;
      }

      if (status === PaymentStatus.FAILED) {
        failedCount += row.count;
      }

      if (status === PaymentStatus.SUCCEEDED || status === PaymentStatus.REFUNDED) {
        grossRevenueMinor += amount;
        refundedMinor += refunded;
        if (status === PaymentStatus.SUCCEEDED) {
          succeededCount += row.count;
        } else {
          refundedCount += row.count;
        }

        const curr = currencyMap.get(row.currency) ?? {
          currency: row.currency,
          grossRevenueMinor: 0,
          refundedMinor: 0,
          netRevenueMinor: 0,
          succeededCount: 0,
          refundedCount: 0,
        };
        curr.grossRevenueMinor += amount;
        curr.refundedMinor += refunded;
        curr.netRevenueMinor = curr.grossRevenueMinor - curr.refundedMinor;
        if (status === PaymentStatus.SUCCEEDED) {
          curr.succeededCount += row.count;
        } else {
          curr.refundedCount += row.count;
        }
        currencyMap.set(row.currency, curr);
      }
    }

    return {
      filters: {
        from: filters.from ? filters.from.toISOString() : null,
        to: filters.to ? filters.to.toISOString() : null,
        eventId: filters.eventId ?? null,
      },
      generatedAt: new Date().toISOString(),
      users: {
        totalUsers: activeUsers + inactiveUsers,
        activeUsers,
        inactiveUsers,
        byRole: usersByRole,
      },
      events: {
        totalEvents,
        byStatus: eventsByStatus,
      },
      bookings: {
        totalBookings,
        confirmedBookings: bookingsByStatus[BookingStatus.CONFIRMED],
        pendingPaymentBookings: bookingsByStatus[BookingStatus.PENDING_PAYMENT],
        cancelledBookings: bookingsByStatus[BookingStatus.CANCELLED],
        expiredBookings: bookingsByStatus[BookingStatus.EXPIRED],
        totalSeatsBooked: confirmedSeatRows[0]?.count ?? 0,
        byStatus: bookingsByStatus,
      },
      revenue: {
        grossRevenueMinor,
        refundedMinor,
        netRevenueMinor: grossRevenueMinor - refundedMinor,
        succeededCount,
        failedCount,
        refundedCount,
        byCurrency: Array.from(currencyMap.values()).sort((a, b) =>
          a.currency.localeCompare(b.currency),
        ),
        byStatus: Array.from(statusMap.values()),
      },
    };
  }

  public async fetchBookingTrends(filters: AnalyticsFilters): Promise<BookingTrendPointDto[]> {
    const bookingWhere = buildSqlAnd(buildBookingWhereClauses(filters, 'b'));
    const paymentWhere = buildSqlAnd([
      Prisma.sql`p.status IN ('SUCCEEDED'::"PaymentStatus", 'REFUNDED'::"PaymentStatus")`,
      ...buildPaymentWhereClauses(filters),
    ]);

    const [bookingRows, paymentRows] = await Promise.all([
      this.prisma.$queryRaw<BookingTrendRow[]>`
        SELECT
          TO_CHAR(DATE_TRUNC('day', b.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
          b.status,
          COUNT(*)::int AS count
        FROM bookings b
        WHERE ${bookingWhere}
        GROUP BY day, b.status
        ORDER BY day ASC
      `,
      this.prisma.$queryRaw<PaymentTrendRow[]>`
        SELECT
          TO_CHAR(DATE_TRUNC('day', p.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
          p.status,
          COALESCE(SUM(p.amount_minor), 0)::bigint AS total_amount_minor,
          COALESCE(SUM(p.refunded_minor), 0)::bigint AS refunded_minor
        FROM payments p
        INNER JOIN bookings b ON b.id = p.booking_id
        WHERE ${paymentWhere}
        GROUP BY day, p.status
        ORDER BY day ASC
      `,
    ]);

    const pointMap = new Map<string, BookingTrendPointDto>();
    const ensurePoint = (date: string): BookingTrendPointDto => {
      const existing = pointMap.get(date);
      if (existing) {
        return existing;
      }
      const created: BookingTrendPointDto = {
        date,
        totalBookings: 0,
        confirmedBookings: 0,
        pendingPaymentBookings: 0,
        cancelledBookings: 0,
        expiredBookings: 0,
        grossRevenueMinor: 0,
        refundedMinor: 0,
        netRevenueMinor: 0,
      };
      pointMap.set(date, created);
      return created;
    };

    for (const row of bookingRows) {
      const point = ensurePoint(row.day);
      point.totalBookings += row.count;
      const status = row.status as unknown as BookingStatus;
      if (status === BookingStatus.CONFIRMED) point.confirmedBookings += row.count;
      else if (status === BookingStatus.PENDING_PAYMENT) point.pendingPaymentBookings += row.count;
      else if (status === BookingStatus.CANCELLED) point.cancelledBookings += row.count;
      else if (status === BookingStatus.EXPIRED) point.expiredBookings += row.count;
    }

    for (const row of paymentRows) {
      const point = ensurePoint(row.day);
      const amount = Number(row.total_amount_minor);
      const refunded = Number(row.refunded_minor);
      point.grossRevenueMinor += amount;
      point.refundedMinor += refunded;
      point.netRevenueMinor = point.grossRevenueMinor - point.refundedMinor;
    }

    return Array.from(pointMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  }

  public async fetchEventPerformance(filters: EventPerformanceFilters): Promise<{
    items: EventPerformanceItemDto[];
    meta: PaginationMeta;
  }> {
    const eventWhere = filters.eventId
      ? Prisma.sql`e.id = ${filters.eventId}::uuid`
      : Prisma.sql`TRUE`;
    const offset = (filters.page - 1) * filters.limit;

    const [countRows, events] = await Promise.all([
      this.prisma.$queryRaw<Array<{ total: number }>>`
        SELECT COUNT(*)::int AS total
        FROM events e
        WHERE ${eventWhere}
      `,
      this.prisma.$queryRaw<EventBaseRow[]>`
        SELECT e.id, e.title, e.slug, e.category, e.status, e.starts_at, e.ends_at
        FROM events e
        WHERE ${eventWhere}
        ORDER BY e.starts_at DESC, e.created_at DESC
        LIMIT ${filters.limit}
        OFFSET ${offset}
      `,
    ]);

    const totalItems = countRows[0]?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(totalItems / filters.limit));

    if (events.length === 0) {
      return {
        items: [],
        meta: {
          page: filters.page,
          limit: filters.limit,
          totalItems,
          totalPages,
        },
      };
    }

    const eventIds = events.map((evt) => evt.id);
    const eventIdsArraySql = Prisma.sql`${eventIds}::uuid[]`;
    const bookingWhere = buildSqlAnd([
      Prisma.sql`b.event_id = ANY(${eventIdsArraySql})`,
      ...buildBookingWhereClauses({ from: filters.from, to: filters.to }, 'b'),
    ]);
    const paymentWhere = buildSqlAnd([
      Prisma.sql`b.event_id = ANY(${eventIdsArraySql})`,
      Prisma.sql`p.status IN ('SUCCEEDED'::"PaymentStatus", 'REFUNDED'::"PaymentStatus")`,
      ...buildPaymentWhereClauses({ from: filters.from, to: filters.to }),
    ]);

    const [seatRows, bookingRows, paymentRows] = await Promise.all([
      this.prisma.$queryRaw<EventSeatCountRow[]>`
        SELECT event_id, status, COUNT(*)::int AS count
        FROM event_seats
        WHERE event_id = ANY(${eventIdsArraySql})
        GROUP BY event_id, status
      `,
      this.prisma.$queryRaw<EventBookingCountRow[]>`
        SELECT b.event_id, b.status, COUNT(*)::int AS count
        FROM bookings b
        WHERE ${bookingWhere}
        GROUP BY b.event_id, b.status
      `,
      this.prisma.$queryRaw<EventPaymentAggRow[]>`
        SELECT
          b.event_id,
          p.status,
          p.currency,
          COALESCE(SUM(p.amount_minor), 0)::bigint AS total_amount_minor,
          COALESCE(SUM(p.refunded_minor), 0)::bigint AS refunded_minor
        FROM payments p
        INNER JOIN bookings b ON b.id = p.booking_id
        WHERE ${paymentWhere}
        GROUP BY b.event_id, p.status, p.currency
      `,
    ]);

    const itemMap = new Map<string, EventPerformanceItemDto>();
    for (const evt of events) {
      itemMap.set(evt.id, {
        eventId: evt.id,
        title: evt.title,
        slug: evt.slug,
        category: evt.category,
        status: evt.status as unknown as EventStatus,
        startsAt: evt.starts_at.toISOString(),
        endsAt: evt.ends_at.toISOString(),
        totalSeats: 0,
        availableSeats: 0,
        heldSeats: 0,
        bookedSeats: 0,
        blockedSeats: 0,
        occupancyRate: 0,
        confirmedBookings: 0,
        pendingPaymentBookings: 0,
        cancelledBookings: 0,
        expiredBookings: 0,
        grossRevenueMinor: 0,
        refundedMinor: 0,
        netRevenueMinor: 0,
        currency: null,
      });
    }

    for (const row of seatRows) {
      const item = itemMap.get(row.event_id);
      if (!item) continue;
      item.totalSeats += row.count;
      if (row.status === 'AVAILABLE') item.availableSeats += row.count;
      else if (row.status === 'HELD') item.heldSeats += row.count;
      else if (row.status === 'BOOKED') item.bookedSeats += row.count;
      else if (row.status === 'BLOCKED') item.blockedSeats += row.count;
    }

    for (const row of bookingRows) {
      const item = itemMap.get(row.event_id);
      if (!item) continue;
      const status = row.status as unknown as BookingStatus;
      if (status === BookingStatus.CONFIRMED) item.confirmedBookings += row.count;
      else if (status === BookingStatus.PENDING_PAYMENT) item.pendingPaymentBookings += row.count;
      else if (status === BookingStatus.CANCELLED) item.cancelledBookings += row.count;
      else if (status === BookingStatus.EXPIRED) item.expiredBookings += row.count;
    }

    for (const row of paymentRows) {
      const item = itemMap.get(row.event_id);
      if (!item) continue;
      const amount = Number(row.total_amount_minor);
      const refunded = Number(row.refunded_minor);
      item.grossRevenueMinor += amount;
      item.refundedMinor += refunded;
      item.netRevenueMinor = item.grossRevenueMinor - item.refundedMinor;
      if (!item.currency) {
        item.currency = row.currency;
      }
    }

    const items = events.map((evt) => {
      const item = itemMap.get(evt.id)!;
      item.occupancyRate =
        item.totalSeats > 0 ? Number((item.bookedSeats / item.totalSeats).toFixed(4)) : 0;
      return item;
    });

    return {
      items,
      meta: {
        page: filters.page,
        limit: filters.limit,
        totalItems,
        totalPages,
      },
    };
  }
}
