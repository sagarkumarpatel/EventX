# EventX — System Architecture

## 1. Architectural Style: Modular Monolith

EventX starts as a **modular monolith** in `apps/api` paired with a **Next.js App Router** frontend (`apps/web`).

Why modular monolith instead of microservices on day one:
- **ACID Transactions Across Boundaries**: Holding seats (`event_seats`), creating `bookings` + `booking_items`, recording `idempotency_keys`, and writing `outbox_events` can all happen inside **one atomic PostgreSQL transaction** without two-phase commit or distributed sagas.
- **Zero Inter-Service Network Overhead**: Module calls happen via typed in-process service interfaces rather than HTTP/gRPC hops.
- **Future Extraction Ready**: Each module owns its own routes, controllers, services, repositories, validation schemas, types, and tests. Cross-module communication goes through exported module services (never by reaching into another module's internal database tables directly).

---

## 2. Backend Module Boundaries (`apps/api/src/modules`)

| Module | Owns Entities | Primary Responsibilities |
| :--- | :--- | :--- |
| `auth` | `refresh_tokens` | Registration, login, JWT access tokens, rotating hashed refresh tokens, RBAC guards |
| `users` | `users` | User profiles, role queries, account status |
| `venues` | `venues`, `venue_seats` | Physical venue definitions and seating maps |
| `events` | `events` | Event lifecycle (`DRAFT`, `PUBLISHED`, `CANCELLED`), search, filtering, pagination |
| `inventory` | `event_seats` | Event-scoped seat instances, pricing tiers, state transitions (`AVAILABLE`, `HELD`, `BOOKED`, `BLOCKED`) |
| `bookings` | `bookings`, `booking_items`, `idempotency_keys` | Atomic seat holds, checkout orchestration, booking history, expiry cleanup |
| `payments` | `payments`, `webhook_events` | Payment provider adapter, order creation, signature-verified webhooks, refunds |
| `notifications` | `outbox_events` | Transactional outbox relay + RabbitMQ consumers for async email/alerts |
| `analytics` | Read views / aggregations | Revenue, occupancy, booking trends, conversion metrics |
| `admin` | `audit_logs` | Platform-wide moderation, user/event administration, audit trail |

### Layering Inside Each Module

```text
HTTP Request
  -> Express Middleware (Request ID -> Pino Logger -> Security Headers -> Rate Limit -> Auth/RBAC -> Zod Validation)
  -> Controller (parses HTTP input, calls Service, formats consistent JSON response)
  -> Service (business rules, transaction boundaries, cross-module orchestration)
  -> Repository (Prisma queries & row-level SQL locks)
  -> PostgreSQL / Redis / RabbitMQ
```

**Strict Rule**: Controllers never contain business logic or SQL/Prisma calls, and repositories never make HTTP or business-policy decisions.

---

## 3. High-Concurrency Booking & Double-Booking Prevention

When thousands of users request the same seats simultaneously:

1. **Idempotency Check**: Client sends an `Idempotency-Key` header. If the key already completed for this user and request hash, return the stored response without re-executing.
2. **Deterministic Row-Level Locking**: Inside a PostgreSQL transaction (`BEGIN`), the backend sorts requested `event_seat_id` UUIDs lexicographically and executes:
   ```sql
   SELECT id, status, price_minor, hold_expires_at
   FROM event_seats
   WHERE event_id = $1 AND id = ANY($2::uuid[])
   ORDER BY id ASC
   FOR UPDATE;
   ```
   - Sorting IDs prevents circular lock waits (**deadlocks**) when User A selects `[seat1, seat2]` and User B selects `[seat2, seat1]`.
3. **Atomic Verification & Transition**:
   - Verify every requested seat exists, belongs to the event, and is `AVAILABLE` (or has an expired `HELD` timestamp that can be safely reclaimed).
   - If any seat is unavailable, roll back the entire transaction and return `409 Conflict` (all-or-nothing atomicity).
   - Transition seats to `HELD`, set `hold_expires_at = NOW() + INTERVAL '10 minutes'`, and insert `bookings` (`PENDING_PAYMENT`) + `booking_items` using backend-authoritative `price_minor`.
4. **Redis Coordination (Cache & Fast-Path Expiry Signals)**:
   - Redis stores ephemeral hold keys (`hold:<bookingId>`) with TTL for quick lookups and rate-limiting, while PostgreSQL remains the **sole authoritative owner**.
5. **Safe Expiration Cleanup**:
   - A background worker finds expired holds where `status = 'HELD' AND hold_expires_at < NOW()` and transitions only `PENDING_PAYMENT` bookings to `EXPIRED` and seats back to `AVAILABLE` inside a transaction (`WHERE status = 'HELD'`). Already `BOOKED` seats can never be released by a stale job.

---

## 4. Payment Consistency & Asynchronous Notifications

- **Never Confirm on Redirect**: Bookings transition to `CONFIRMED` (`event_seats`: `HELD -> BOOKED`) only after backend verification of a cryptographically signed payment provider webhook or verified server-to-server capture.
- **Webhook Idempotency**: Incoming webhooks insert their provider `event_id` into `webhook_events` (unique constraint). Duplicate deliveries short-circuit safely with `200 OK`.
- **Late Payment After Expiry**: If a `SUCCEEDED` webhook arrives after the hold already expired and the seat is no longer available, the payment service records the conflict and triggers an auditable automatic refund workflow rather than double-booking the seat.
- **Transactional Outbox Pattern**: When a booking confirms or expires, the service writes a row to `outbox_events` in the **same PostgreSQL transaction** as the booking state change. An outbox relay publishes those events to **RabbitMQ** durable exchanges/queues, ensuring notifications never get lost if RabbitMQ is temporarily unreachable and never fire if the database transaction rolls back.

---

## 5. Caching, Scaling & Observability Path

- **Read Caching (Phase 8)**: Redis caches event listings and event details (cache-aside with explicit invalidation on publish/update/cancel). Confirmed seat availability queries during booking **always** validate against PostgreSQL.
- **Horizontal Scaling (Phase 9)**: Multiple stateless `apps/api` containers run behind **Nginx** using Redis-backed rate limiting, PostgreSQL connection pooling, circuit breakers/timeouts/retries around external payment calls, and graceful shutdown (`SIGTERM` drains HTTP requests and closes DB/Redis/RabbitMQ connections).
- **Observability (Phases 1 & 12)**: Request IDs correlate Pino JSON logs across requests, `/health` (liveness) and `/ready` (dependency readiness) support container orchestration, and Prometheus + Grafana expose latency, error rates, cache hit ratios, and queue lag.
