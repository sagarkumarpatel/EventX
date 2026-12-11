import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient, UserRole as PrismaUserRole } from '../../apps/api/src/generated/prisma';

const rootDir = path.resolve(__dirname, '../..');
const rootEnv = path.join(rootDir, '.env');
if (fs.existsSync(rootEnv)) {
  dotenv.config({ path: rootEnv });
}

const HOST_API_BASE = process.env.LOAD_HOST_API_URL ?? 'http://localhost:8080/api/v1';
const CONTAINER_BASE_URL = process.env.LOAD_CONTAINER_BASE_URL ?? 'http://nginx';
const DOCKER_NETWORK = process.env.LOAD_DOCKER_NETWORK ?? 'eventx_eventx-network';
const SUMMARY_DIR =
  process.env.LOAD_SUMMARY_DIR ?? path.join(rootDir, 'test-results', 'k6-summaries');

async function apiJson<T>(
  route: string,
  options: RequestInit & { token?: string } = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  const res = await fetch(`${HOST_API_BASE}${route}`, { ...options, headers });
  const json = (await res.json()) as { success: boolean; data: T; error?: { message: string } };
  if (!res.ok || !json.success) {
    throw new Error(`API ${route} failed (${res.status}): ${json.error?.message ?? 'Unknown'}`);
  }
  return json.data;
}

function runK6Container(
  scriptName: string,
  summaryFileName: string,
  envVars: Record<string, string>,
): Record<string, unknown> {
  fs.mkdirSync(SUMMARY_DIR, { recursive: true });
  const scriptsHostDir = path.join(rootDir, 'tests', 'load');

  const args = [
    'run',
    '--rm',
    '--network',
    DOCKER_NETWORK,
    '-v',
    `${scriptsHostDir}:/scripts:ro`,
    '-v',
    `${SUMMARY_DIR}:/summaries`,
  ];

  for (const [k, v] of Object.entries(envVars)) {
    args.push('-e', `${k}=${v}`);
  }

  args.push(
    'grafana/k6:latest',
    'run',
    `--summary-export=/summaries/${summaryFileName}`,
    `/scripts/${scriptName}`,
  );

  execFileSync('docker', args, { stdio: 'inherit' });
  const raw = fs.readFileSync(path.join(SUMMARY_DIR, summaryFileName), 'utf8');
  return JSON.parse(raw) as Record<string, unknown>;
}

function extractExplainTimeMs(planRows: Array<{ 'QUERY PLAN': string }>): number | null {
  for (const row of planRows) {
    const match = /Execution Time:\s+([0-9.]+)\s+ms/i.exec(row['QUERY PLAN']);
    if (match?.[1]) {
      return Number(match[1]);
    }
  }
  return null;
}

async function main() {
  const prisma = new PrismaClient({
    datasources: {
      db: {
        url:
          process.env.DATABASE_URL ??
          'postgresql://eventx:eventx_local_dev_pw@localhost:5433/eventx?schema=public',
      },
    },
  });

  const runTag = crypto.randomUUID().slice(0, 8);
  const password = 'Password123!';
  const trackedUserIds: string[] = [];
  let venueId = '';
  let eventId = '';

  try {
    console.log(`\n[k6-suite] Seeding load-test fixtures (tag=${runTag})...`);
    const orgEmail = `load-org-${runTag}@eventx.test`;
    const orgReg = await apiJson<{ user: { id: string } }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email: orgEmail, password, fullName: 'Load Organizer' }),
    });
    trackedUserIds.push(orgReg.user.id);
    await prisma.user.update({
      where: { id: orgReg.user.id },
      data: { role: PrismaUserRole.ORGANIZER },
    });
    const orgLogin = await apiJson<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: orgEmail, password }),
    });
    const orgToken = orgLogin.accessToken;

    const customerTokens: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      const custEmail = `load-cust-${i}-${runTag}@eventx.test`;
      const reg = await apiJson<{ user: { id: string }; accessToken: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email: custEmail, password, fullName: `Load Customer ${i}` }),
      });
      trackedUserIds.push(reg.user.id);
      customerTokens.push(reg.accessToken);
    }

    const venue = await apiJson<{ id: string }>('/venues', {
      method: 'POST',
      token: orgToken,
      body: JSON.stringify({
        name: `Load Test Stadium ${runTag}`,
        city: 'Bengaluru',
        address: '100 Load Arena Way',
        totalCapacity: 100,
      }),
    });
    venueId = venue.id;

    const seatsInput = Array.from({ length: 65 }, (_, idx) => ({
      section: idx < 20 ? 'VIP' : 'Main',
      rowLabel: 'A',
      seatNumber: String(idx + 1),
      seatCategory: idx < 20 ? 'VIP' : 'STANDARD',
    }));

    await apiJson(`/venues/${venueId}/seats`, {
      method: 'POST',
      token: orgToken,
      body: JSON.stringify({ seats: seatsInput }),
    });

    const startsAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 76 * 60 * 60 * 1000).toISOString();
    const createdEvent = await apiJson<{ id: string; slug: string }>('/events', {
      method: 'POST',
      token: orgToken,
      body: JSON.stringify({
        venueId,
        title: `Load Scale Concert ${runTag}`,
        category: 'Concert',
        description: 'High-concurrency k6 load benchmark event.',
        startsAt,
        endsAt,
      }),
    });
    eventId = createdEvent.id;

    await apiJson(`/events/${eventId}/publish`, {
      method: 'POST',
      token: orgToken,
      body: JSON.stringify({
        tiers: [
          { seatCategory: 'VIP', priceMinor: 8000, currency: 'USD' },
          { seatCategory: 'STANDARD', priceMinor: 4000, currency: 'USD' },
        ],
      }),
    });

    const eventSeats = await prisma.eventSeat.findMany({
      where: { eventId },
      orderBy: { id: 'asc' },
      select: { id: true },
    });

    const targetSeatId = eventSeats[0]!.id;
    const poolSeatIds = eventSeats.slice(1, 61).map((s) => s.id);
    const tokensJson = JSON.stringify(customerTokens);

    // 1. Browse Events Load Test
    console.log('\n[k6-suite] Running 1/3: browse-events.js ...');
    const browseSummary = runK6Container('browse-events.js', 'browse-events.json', {
      BASE_URL: CONTAINER_BASE_URL,
      EVENT_ID: eventId,
      EVENT_SLUG: createdEvent.slug,
    });

    // 2. Single-Seat 1,000-Request Contention Storm
    console.log('\n[k6-suite] Running 2/3: seat-contention.js ...');
    const contentionSummary = runK6Container('seat-contention.js', 'seat-contention.json', {
      BASE_URL: CONTAINER_BASE_URL,
      EVENT_ID: eventId,
      TARGET_SEAT_ID: targetSeatId,
      TOKENS_JSON: tokensJson,
    });

    // 3. Mixed Multi-Instance Checkout & Settlement Load Test
    console.log('\n[k6-suite] Running 3/3: mixed-checkout-scale.js ...');
    const mixedSummary = runK6Container('mixed-checkout-scale.js', 'mixed-checkout-scale.json', {
      BASE_URL: CONTAINER_BASE_URL,
      EVENT_ID: eventId,
      EVENT_SLUG: createdEvent.slug,
      POOL_SEAT_IDS: JSON.stringify(poolSeatIds),
      TOKENS_JSON: tokensJson,
    });

    // Give background outbox & consumer workers a moment to flush RabbitMQ queue
    await new Promise((resolve) => setTimeout(resolve, 4500));

    // Verify zero duplicate confirmed/held seats in PostgreSQL
    const duplicateSeats = await prisma.$queryRaw<Array<{ event_seat_id: string; cnt: number }>>`
      SELECT bi.event_seat_id, COUNT(*)::int AS cnt
      FROM booking_items bi
      INNER JOIN bookings b ON b.id = bi.booking_id
      WHERE b.event_id = ${eventId}::uuid
        AND b.status IN ('CONFIRMED'::"BookingStatus", 'PENDING_PAYMENT'::"BookingStatus")
      GROUP BY bi.event_seat_id
      HAVING COUNT(*) > 1
    `;

    const contentionSeatBookings = await prisma.bookingItem.count({
      where: {
        eventSeatId: targetSeatId,
        booking: {
          status: { in: ['CONFIRMED', 'PENDING_PAYMENT'] },
        },
      },
    });

    // Measure PostgreSQL EXPLAIN ANALYZE latencies
    const eventsExplain = await prisma.$queryRaw<Array<{ 'QUERY PLAN': string }>>`
      EXPLAIN ANALYZE
      SELECT id, title, slug, starts_at
      FROM events
      WHERE status = 'PUBLISHED'::"EventStatus" AND ends_at > NOW()
      ORDER BY starts_at ASC
      LIMIT 12
    `;
    const seatsExplain = await prisma.$queryRaw<Array<{ 'QUERY PLAN': string }>>`
      EXPLAIN ANALYZE
      SELECT id, status, price_minor
      FROM event_seats
      WHERE event_id = ${eventId}::uuid
    `;

    // Measure Outbox & Notification processing delays for this run
    const bookingIdsRows = await prisma.booking.findMany({
      where: { eventId },
      select: { id: true },
    });
    const bookingIds = bookingIdsRows.map((b) => b.id);
    const paymentRows =
      bookingIds.length > 0
        ? await prisma.payment.findMany({
            where: { bookingId: { in: bookingIds } },
            select: { id: true },
          })
        : [];
    const aggregateIds = [...bookingIds, ...paymentRows.map((p) => p.id)];

    const outboxTiming =
      aggregateIds.length > 0
        ? await prisma.$queryRaw<
            Array<{ total: number; published: number; avg_delay_ms: number | null }>
          >`
            SELECT
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'PUBLISHED'::"OutboxStatus")::int AS published,
              AVG(EXTRACT(EPOCH FROM (published_at - created_at)) * 1000)::float AS avg_delay_ms
            FROM outbox_events
            WHERE aggregate_id = ANY(${aggregateIds}::uuid[])
          `
        : [];

    const notifTiming = await prisma.$queryRaw<
      Array<{ total: number; sent: number; avg_delay_ms: number | null }>
    >`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'SENT'::"NotificationStatus")::int AS sent,
        AVG(EXTRACT(EPOCH FROM (sent_at - created_at)) * 1000)::float AS avg_delay_ms
      FROM notifications
      WHERE user_id = ANY(${trackedUserIds}::uuid[])
    `;

    // Sample cache telemetry across Nginx replicas
    const cacheSamples = await Promise.all(
      Array.from({ length: 4 }, () => apiJson('/health/cache')),
    );

    const report = {
      runTag,
      integrity: {
        duplicateActiveOrConfirmedSeats: duplicateSeats.length,
        targetContentionSeatOwners: contentionSeatBookings,
      },
      dbQueryLatencyMs: {
        publicEventsExplainMs: extractExplainTimeMs(eventsExplain),
        eventSeatsExplainMs: extractExplainTimeMs(seatsExplain),
      },
      asyncQueueDelay: {
        outbox: outboxTiming[0] ?? null,
        notifications: notifTiming[0] ?? null,
      },
      cacheStatsSamples: cacheSamples,
      k6Metrics: {
        browseEvents: browseSummary.metrics,
        seatContention: contentionSummary.metrics,
        mixedCheckoutScale: mixedSummary.metrics,
      },
    };

    const reportPath = path.join(SUMMARY_DIR, 'phase11-load-report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log('\n[k6-suite] Measured Benchmark Report written to:', reportPath);
    console.log(JSON.stringify(report, null, 2));

    if (duplicateSeats.length > 0 || contentionSeatBookings !== 1) {
      throw new Error(
        `Integrity assertion failed: duplicates=${duplicateSeats.length}, targetOwners=${contentionSeatBookings}`,
      );
    }
  } finally {
    console.log('\n[k6-suite] Cleaning up load-test database rows...');
    if (eventId) {
      const bookings = await prisma.booking.findMany({
        where: { eventId },
        select: { id: true },
      });
      const bookingIds = bookings.map((b) => b.id);
      const payments =
        bookingIds.length > 0
          ? await prisma.payment.findMany({
              where: { bookingId: { in: bookingIds } },
              select: { id: true, providerOrderId: true },
            })
          : [];
      const paymentIds = payments.map((p) => p.id);
      const orderIds = payments.map((p) => p.providerOrderId);

      if (orderIds.length > 0) {
        await prisma.$executeRaw`
          DELETE FROM webhook_events
          WHERE payload->>'providerOrderId' = ANY(${orderIds}::text[])
        `;
      }
      if (bookingIds.length > 0 || paymentIds.length > 0) {
        await prisma.outboxEvent.deleteMany({
          where: { aggregateId: { in: [...bookingIds, ...paymentIds] } },
        });
        await prisma.auditLog.deleteMany({
          where: { targetId: { in: [...bookingIds, ...paymentIds] } },
        });
      }
      if (paymentIds.length > 0) {
        await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
      }
      if (bookingIds.length > 0) {
        await prisma.bookingItem.deleteMany({ where: { bookingId: { in: bookingIds } } });
        await prisma.booking.deleteMany({ where: { id: { in: bookingIds } } });
      }
      await prisma.eventSeat.deleteMany({ where: { eventId } });
      await prisma.eventPricingTier.deleteMany({ where: { eventId } });
      await prisma.event.deleteMany({ where: { id: eventId } });
    }
    if (venueId) {
      await prisma.venueSeat.deleteMany({ where: { venueId } });
      await prisma.venue.deleteMany({ where: { id: venueId } });
    }
    if (trackedUserIds.length > 0) {
      await prisma.notification.deleteMany({ where: { userId: { in: trackedUserIds } } });
      await prisma.idempotencyKey.deleteMany({ where: { userId: { in: trackedUserIds } } });
      await prisma.refreshToken.deleteMany({ where: { userId: { in: trackedUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: trackedUserIds } } });
    }

    await prisma.$disconnect();
  }
}

void main();
