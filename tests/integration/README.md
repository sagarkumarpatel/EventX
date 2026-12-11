# Integration, Concurrency & Failure-Scenario Tests

EventX verifies concurrency safety and failure recovery across its modular monolith via Vitest + Supertest integration suites executing against live Docker PostgreSQL, Redis, and RabbitMQ services:

- **Cross-Module Failure Injection** ([`apps/api/src/reliability.test.ts`](../../apps/api/src/reliability.test.ts)):
  - **Redis unavailable**: rate limiter fails open, booking holds execute atomically in PostgreSQL, discovery/analytics caches report `X-Cache: BYPASS`.
  - **RabbitMQ unavailable**: checkout & webhook settlement persist `outbox_events` durably; `OutboxRelayWorker` schedules retry backoff and recovers cleanly once the broker reconnects.
  - **Payment provider timeout**: `ResilientPaymentProvider` aborts slow upstream calls at `EXTERNAL_CALL_TIMEOUT_MS` and trips the circuit breaker (`503`) without leaving orphaned seat locks.
  - **Reservation expiry during payment**: `BookingExpiryWorker` releases expired holds cleanly; late webhook settlements auto-refund when another customer has acquired the seat.
  - **Database connection failure**: `/ready` returns `503` `degraded` and `NODE_ENV=production` redacts internal DB connection details behind `INTERNAL_SERVER_ERROR`.
- **Module-Level Integration & Concurrency Suites**:
  - Multi-seat atomic reservations & 10-way concurrent race + deadlock order tests: [`apps/api/src/modules/bookings/booking.test.ts`](../../apps/api/src/modules/bookings/booking.test.ts)
  - Webhook HMAC verification, duplicate replay deduplication, & late-payment recovery: [`apps/api/src/modules/payments/payment.test.ts`](../../apps/api/src/modules/payments/payment.test.ts)
  - Multi-instance `FOR UPDATE SKIP LOCKED` worker coordination & graceful draining: [`apps/api/src/modules/health/scaling-coordination.test.ts`](../../apps/api/src/modules/health/scaling-coordination.test.ts)
