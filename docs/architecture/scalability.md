# EventX — Horizontal Scaling & Distributed Resilience Architecture

EventX scales horizontally by keeping `apps/api` stateless behind **Nginx** while coordinating shared state through PostgreSQL, Redis, and RabbitMQ.

---

## 1. Load-Balanced Multi-Instance Topology (`docker-compose.scale.yml`)

- **Nginx Reverse Proxy (`infrastructure/nginx/nginx.conf`)**:
  - Upstream `eventx_api` balances traffic across `api-1:4000` and `api-2:4000` with `keepalive 32`, `max_fails=3`, and `fail_timeout=15s`.
  - Appends `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`, and preserves `X-Request-Id`.
  - Sets bounded proxy timeouts (`3s` connect, `15s` send/read) and restricts `proxy_next_upstream` to `error timeout` (never automatically retrying non-idempotent POST requests on upstream HTTP errors).
- **Stateless Express Replicas (`api-1`, `api-2`)**:
  - Built via multi-stage Alpine container `infrastructure/docker/api.Dockerfile` (Linux Prisma Client generated in builder, non-root `node` runtime user).
  - Configured with `TRUST_PROXY=1` so `express-rate-limit` inspects the real client IP from `X-Forwarded-For`.
  - Emit `X-Instance-Id` response headers and include `instanceId` on `GET /health` for live instance observability.

---

## 2. Distributed Coordination Without Unnecessary Locks

| Workload | Coordination Mechanism | Why No Distributed Lock (Redlock) |
| :--- | :--- | :--- |
| Seat reservations & cancellations | PostgreSQL ACID transaction + sorted `FOR UPDATE` locks + `UNIQUE` constraints | Single authoritative DB transaction guarantees atomicity without Redis lease-expiry split-brain risk. |
| Expired hold sweeps (`BookingExpiryWorker`) | `SELECT ... FROM bookings WHERE status='PENDING_PAYMENT' AND expires_at <= NOW() FOR UPDATE SKIP LOCKED` | Multiple worker loops across `api-1`/`api-2` claim disjoint expired bookings safely. |
| Transactional outbox relay (`OutboxRelayWorker`) | `FOR UPDATE SKIP LOCKED` + 30s `next_retry_at` lease | Prevents duplicate batch claims while avoiding holding DB locks over RabbitMQ I/O. |
| Rate limiting (`FailOpenRedisRateLimitStore`) | Atomic Redis Lua `INCR` + `PEXPIRE` (`rl:auth:`, `rl:write:`) | Shared per-IP quota enforced across all replicas; fails open on transient Redis outages. |
| Notification consumption (`NotificationConsumerWorker`) | RabbitMQ competing consumers (`prefetch=10`) + PostgreSQL `INSERT ... ON CONFLICT (outbox_event_id) DO NOTHING` | At-most-once customer email dispatch despite at-least-once broker delivery. |

Gateway webhooks (`/api/v1/webhooks/payments`) are excluded from per-IP `rl:write:` rate limits so shared gateway IPs cannot be throttled during high checkout volume.

---

## 3. PostgreSQL Connection Pool Budgeting

`buildPooledDatabaseUrl` (`apps/api/src/infrastructure/prisma.ts`) enforces per-instance pool limits via `DB_CONNECTION_LIMIT` (default `15`) and `DB_POOL_TIMEOUT_SECONDS` (default `10`).

For 2 scaled API replicas against PostgreSQL's default `max_connections = 100`:
- `api-1` (`<= 15`) + `api-2` (`<= 15`) = `<= 30` active/idle Prisma connections
- Leaves ample headroom for migrations, admin queries, monitoring, and horizontal expansion up to `5`–`6` replicas before requiring external PgBouncer connection multiplexing.

---

## 4. Fault Isolation & External Dependency Resilience

External payment calls run inside `ResilientPaymentProvider` (`apps/api/src/modules/payments/resilient-payment.provider.ts`), built over `apps/api/src/shared/resilience.ts`:

1. **Execution Order**: `CircuitBreaker` -> `withRetry` (exponential backoff + full jitter) -> `withTimeout` (`EXTERNAL_CALL_TIMEOUT_MS`).
2. **Fault Classification (`isTransientError`)**: Only 5xx / timeout / network errors retry and advance the circuit failure counter. Deterministic 4xx client errors fail fast without retrying or tripping the circuit.
3. **Circuit State Machine**:
   - `CLOSED`: Normal flow. Trips to `OPEN` after `CIRCUIT_BREAKER_FAILURE_THRESHOLD` consecutive transient failures.
   - `OPEN`: Short-circuits immediately (`503 SERVICE_UNAVAILABLE`) with zero upstream socket wait for `CIRCUIT_BREAKER_RESET_MS`.
   - `HALF_OPEN`: Allows one concurrent probe (`halfOpenMaxProbes=1`); restores `CLOSED` on success or re-opens immediately on failure.
4. **Live Telemetry**: `GET /api/v1/health/resilience` exposes live snapshots (`state`, `consecutiveFailures`, `totalSuccesses`, `totalFailures`, `totalShortCircuited`).

---

## 5. Graceful Shutdown & Readiness Draining

On `SIGINT` or `SIGTERM` (`apps/api/src/server.ts`):
1. Sets `draining = true` (guarded against duplicate signals), causing `GET /ready` (`HealthService.getReadiness`) to immediately return `503` `{ status: 'draining' }` so load balancers stop routing new traffic.
2. Invokes `server.closeIdleConnections?.()` to drop persistent idle Nginx keepalive connections while allowing in-flight HTTP requests to complete cleanly.
3. Drains `BookingExpiryWorker`, `OutboxRelayWorker`, and `NotificationConsumerWorker` (`cancel()` -> await in-flight handlers -> `close()`).
4. Disconnects RabbitMQ, Prisma, and Redis before exiting `0` (with a `10s` failsafe timer).

---

## 6. Read Replicas & Consistency Trade-Offs

EventX does **not** route queries to PostgreSQL read replicas yet. Adding read replicas introduces asynchronous WAL replication lag (`~10ms–seconds`), which requires explicit consistency contracts:
- **Never Acceptable on Read Replicas**: Seat availability prior to checkout, booking locking, payment verification, or idempotency lookups—stale replica reads increase 409 conflicts or risk double-processing bugs.
- **Future Candidates (Phase 10+ / High Read Scale)**: Admin analytics dashboards (`analytics`), organizer historical reports, and Redis cache miss hydration (already mitigated in Phase 8 by Redis look-aside caching achieving `~99%` hit rate on hot discovery reads).
