# EventX — Phase 11 Testing, Reliability & Load Benchmark Report

All test suites and benchmarks documented below were executed directly against live PostgreSQL 16, Redis 7, RabbitMQ 3.13, Nginx, Next.js 15, and multi-instance Express (`apps/api`) containers on local Docker Desktop.

---

## 1. Test Pyramid Summary

| Layer | Runner / Tool | Scope | Files / Specs | Result |
| :--- | :--- | :--- | :--- | :--- |
| Shared Contracts | Vitest (`packages/shared-types`) | Domain enum & type smoke assertions | 1 file | Passed (`1/1`) |
| Backend Unit & Integration | Vitest + Supertest (`apps/api`) | Auth, Venues, Events, Inventory, Bookings, Payments, Outbox/RabbitMQ, Cache, Scaling, Analytics, Admin, Reliability | 26 files | Passed (`87/87`) |
| Frontend Unit & Component | Vitest + React Testing Library (`jsdom`) | API query builders, `Navbar`, `EventCard`, `SeatAvailabilityGrid`, `AnalyticsOverviewSection` | 12 files | Passed (`30/30`) |
| Browser End-to-End | Playwright (`Chromium`) | `/events` search -> `/register` -> seat hold -> sandbox webhook confirmation -> `/bookings` & `/payments` -> `/admin` analytics/users | 1 E2E spec | Passed (`1/1`) |
| Load & Concurrency | Docker `grafana/k6:latest` | `browse-events.js`, `seat-contention.js`, `mixed-checkout-scale.js` via Nginx -> `api-1` + `api-2` | 3 k6 suites | Passed (`0` duplicates) |

---

## 2. Ten Required Reliability & Concurrency Scenarios

| # | Scenario | Verification Artifact | Outcome |
| :---: | :--- | :--- | :--- |
| 1 | Multiple users browsing events | [`tests/load/browse-events.js`](../../tests/load/browse-events.js) | `13,356` requests across 50 VUs (`660.64 req/s`, `0.00%` error rate, `99.63%` cache hit ratio) |
| 2 | Multiple users attempting to reserve one seat | [`apps/api/src/modules/bookings/booking.test.ts`](../../apps/api/src/modules/bookings/booking.test.ts) & [`seat-contention.js`](../../tests/load/seat-contention.js) | Strictly 1 winner (`201 Created`) and 999 `409 Conflict` under 1,000-attempt storm; zero deadlocks |
| 3 | High-volume simultaneous booking storm | [`tests/load/seat-contention.js`](../../tests/load/seat-contention.js) | `1,000` shared iterations across 100 concurrent VUs (`379.38 req/s`, `0` unexpected errors, `targetContentionSeatOwners = 1`) |
| 4 | Redis unavailable | [`apps/api/src/reliability.test.ts`](../../apps/api/src/reliability.test.ts) | Rate limiter fails open, caches degrade to `X-Cache: BYPASS`, booking holds execute atomically in PostgreSQL |
| 5 | RabbitMQ unavailable | [`apps/api/src/reliability.test.ts`](../../apps/api/src/reliability.test.ts) & [`outbox.test.ts`](../../apps/api/src/modules/notifications/outbox.test.ts) | Settlements persist `outbox_events`; `OutboxRelayWorker` backs off on `ECONNREFUSED` and publishes on recovery |
| 6 | Payment provider timeout | [`apps/api/src/reliability.test.ts`](../../apps/api/src/reliability.test.ts) & [`resilient-payment.test.ts`](../../apps/api/src/modules/payments/resilient-payment.test.ts) | `ResilientPaymentProvider` aborts slow calls, trips circuit breaker (`503`), leaves seat locks uncorrupted, heals via half-open probe |
| 7 | Duplicate payment webhook | [`apps/api/src/modules/payments/payment.test.ts`](../../apps/api/src/modules/payments/payment.test.ts) | `webhook_events(provider, provider_event_id)` unique constraint deduplicates replays safely |
| 8 | Reservation expiry during payment | [`apps/api/src/reliability.test.ts`](../../apps/api/src/reliability.test.ts) & [`payment.test.ts`](../../apps/api/src/modules/payments/payment.test.ts) | Late webhook recovers seat if `AVAILABLE`; auto-refunds (`REFUNDED`) if another customer holds the seat |
| 9 | Multiple backend instances | [`tests/load/mixed-checkout-scale.js`](../../tests/load/mixed-checkout-scale.js) & [`scaling-coordination.test.ts`](../../apps/api/src/modules/health/scaling-coordination.test.ts) | Nginx balances requests evenly (`api-1` 50% / `api-2` 50%); `SKIP LOCKED` workers avoid duplicate claims |
| 10 | Database connection failures | [`apps/api/src/reliability.test.ts`](../../apps/api/src/reliability.test.ts) | `GET /ready` reports `503` `degraded`; `NODE_ENV=production` hides internal DB connection errors behind `INTERNAL_SERVER_ERROR` |

---

## 3. Measured Load Benchmark Results (`k6`, Run Tag `0b5b9824`)

Executed via [`tests/load/run-load-suite.ts`](../../tests/load/run-load-suite.ts) against `eventx-nginx` -> `eventx-api-1` + `eventx-api-2` (`DB_CONNECTION_LIMIT=15` each) with `API_WRITE_RATE_LIMIT_MAX=10000` and `AUTH_RATE_LIMIT_MAX=500`.

### 3.1 HTTP Throughput, Latency & Error Rates

| Suite | Workload | Requests | RPS | Avg | p95 | p99 | Error Rate | Replica Split (`api-1` / `api-2`) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `browse-events.js` | 50 VUs, 20s (`events`, `popular`, `detail`, `seats`) | 13,356 | 660.64/s | 62.45 ms | 158.83 ms | 216.97 ms | 0.00% | 6,678 / 6,678 |
| `seat-contention.js` | 100 VUs, 1,000 requests racing 1 seat | 1,000 | 379.38/s | 253.92 ms | 366.15 ms | 407.53 ms | 0.00% unexpected (`1` `201`, `999` `409`) | — |
| `mixed-checkout-scale.js` | 30 VUs, 240 iters (`60/60` checkouts settled) | 600 | 234.34/s | 113.98 ms | 264.51 ms | 306.70 ms | 0.00% | 300 / 300 |

### 3.2 Integrity, Database Query Latency, Cache Hit Ratio & Async Queue Delay

- **Double-Booking & Seat Integrity**:
  - `duplicateActiveOrConfirmedSeats`: **`0`**
  - `targetContentionSeatOwners` (from 1,000-way contention test): **`1`**
- **PostgreSQL `EXPLAIN ANALYZE` Query Execution Latency**:
  - Public published events query (`WHERE status = 'PUBLISHED' AND ends_at > NOW() ORDER BY starts_at ASC LIMIT 12`): **`0.135 ms`**
  - Event seats lookup query (`WHERE event_id = ...`): **`0.080 ms`**
- **Redis Cache Hit Ratio (`browse-events.js` + `/api/v1/health/cache`)**:
  - Client `X-Cache: HIT` ratio on cached discovery endpoints: **`99.63%`** (`9,980` hits / `37` misses)
  - Per-replica `/api/v1/health/cache` `hitRate` samples: **`0.9960`** and **`0.9965`**
- **RabbitMQ Outbox & Notification Queue Delay (`120 / 120` checkout events)**:
  - Outbox relay delay (`published_at - created_at`, under `OUTBOX_POLL_INTERVAL_MS=2000`): **`1,757.89 ms` avg** (`120/120` published)
  - Notification delivery delay (`sent_at - created_at`): **`33.96 ms` avg** (`120/120` marked `SENT`)

---

## 4. Known Limitations & Phase 12 Follow-Ups

1. **Single-Host Local Hardware**: `k6`, Nginx, API replicas, PostgreSQL, Redis, and RabbitMQ shared the same Windows Docker Desktop host; absolute RPS and tail latencies reflect local loopback/virtualized bridge conditions rather than isolated multi-node cloud hardware.
2. **Rate-Limiter Override During Benchmarks**: Because Docker `k6` requests share a single source IP behind Nginx, `API_WRITE_RATE_LIMIT_MAX=10000` and `AUTH_RATE_LIMIT_MAX=500` were set on benchmark containers so `429 RATE_LIMIT_EXCEEDED` would not mask PostgreSQL row-lock contention (`30` auth/15m and `60` write/1m remain the strict defaults).
3. **Sandbox Payment & Log Email Adapters**: Payment checkout and email delivery benchmarks exercised `SandboxPaymentProvider` (HMAC-SHA256) and `LogEmailSender` without external network round-trips to live Stripe/SMTP servers.
4. **Outbox Poll Granularity**: Average outbox publish latency (`~1.76s`) is bounded by `OUTBOX_POLL_INTERVAL_MS=2000`; lowering this interval trades higher poll frequency for faster notification dispatch.
5. **Production Telemetry Stack**: Prometheus scraping endpoints and Grafana dashboards are deferred to **Phase 12 — Deployment and Production Readiness**.
