# Load Testing & High-Concurrency Benchmarks (k6)

EventX executes `k6` load & contention tests via Docker `grafana/k6` against the load-balanced Nginx + multi-instance API stack (`docker-compose.scale.yml`).

## Scripts

1. [`browse-events.js`](./browse-events.js): 50 VUs for 20s hammering public discovery (`/events`, `/events/popular`, `/events/:slug`, `/events/:eventId/seats`), measuring RPS, latency percentiles, and `X-Cache` hit ratio.
2. [`seat-contention.js`](./seat-contention.js): 100 VUs firing 1,000 concurrent `POST /api/v1/bookings` attempts for a **single** physical seat, verifying strictly `1` `201 Created` winner and `999` `409 Conflict` rejections with `0` unexpected errors.
3. [`mixed-checkout-scale.js`](./mixed-checkout-scale.js): 30 VUs executing mixed discovery reads and full seat-hold -> payment order -> HMAC-signed sandbox webhook settlement flows across `api-1` and `api-2`.
4. [`run-load-suite.ts`](./run-load-suite.ts): End-to-end benchmark orchestrator that seeds isolated fixtures, invokes `grafana/k6` on `eventx_eventx-network`, verifies zero duplicate seats in PostgreSQL, captures `EXPLAIN ANALYZE` query timings, cache hit stats, and RabbitMQ outbox/notification delivery delay, and cleans up all synthetic records.

## Running Locally

```powershell
$env:API_WRITE_RATE_LIMIT_MAX="10000"
docker compose -f docker-compose.yml -f docker-compose.scale.yml up -d --build --wait api-1 api-2 nginx
pnpm --filter @eventx/api exec tsx ../../tests/load/run-load-suite.ts
docker compose -f docker-compose.yml -f docker-compose.scale.yml stop api-1 api-2 nginx
```
