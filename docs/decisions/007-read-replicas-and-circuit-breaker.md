# ADR-007: Circuit Breaker Resilience & Deferring PostgreSQL Read Replicas

- **Status**: Accepted
- **Date**: 2026-12-11
- **Related**: [ADR-002](./002-postgresql-transactions-and-double-booking.md), [ADR-006](./006-horizontal-scaling-and-consistency.md), [Scalability Architecture](../architecture/scalability.md)

## Context

When scaling EventX horizontally across multiple API instances behind Nginx:
1. Slow or failed external payment provider HTTP requests can tie up worker event loops and hold database resources if timeouts and circuit isolation are missing.
2. Adding PostgreSQL read replicas is frequently proposed early for read scaling, but introduces replication lag and split read/write routing complexity.

## Decision

1. **External Dependency Isolation (`CircuitBreaker` + Jittered Retries + Timeout)**:
   - Wrap `PaymentProviderAdapter` inside `ResilientPaymentProvider` (`CircuitBreaker` -> `withRetry` -> `withTimeout`).
   - Retry transient 5xx/network/timeout faults with exponential backoff and full jitter (`withRetry`), while never retrying or tripping the circuit on deterministic 4xx business errors.
   - Keep external payment calls outside PostgreSQL row locks (`Tx1 -> PaymentProvider -> Tx2`) so an open circuit fails fast (`503 SERVICE_UNAVAILABLE`) without leaving seats or connections blocked.
2. **Coordinate Workers via PostgreSQL (`FOR UPDATE SKIP LOCKED`) Rather Than Distributed Locks**:
   - Multi-instance `BookingExpiryWorker` and `OutboxRelayWorker` loops rely strictly on `FOR UPDATE SKIP LOCKED` and transactional leases, avoiding Redlock lease-expiry split-brain complexity.
3. **Defer PostgreSQL Read Replicas Until Triggered by Measured Primary Read Saturation**:
   - With Redis look-aside caching absorbing hot public event discovery (`event:detail:*`, `events:list:*`, `events:popular:*`) and Phase 8 `pg_trgm` / composite indexes reducing query costs, a single primary PostgreSQL instance backed by per-replica pooled connections (`DB_CONNECTION_LIMIT=15`) handles transactional and read traffic without introducing WAL replication lag inconsistencies.
   - If future analytics or high-volume reporting (Phase 10+) saturate primary CPU/I/O, read replicas will be introduced strictly for non-authoritative analytics/reporting with explicit lag-tolerance documentation—never for seat availability or payment validation.

## Trade-offs & Consequences

- **Pros**: Eliminates stale-read race conditions caused by replica lag; isolates gateway outages automatically (`CLOSED -> OPEN -> HALF_OPEN`); keeps distributed coordination inside transactional PostgreSQL.
- **Cons**: Primary PostgreSQL remains the single database write/read authority for live inventory and analytics until replica-aware analytics routing becomes necessary.
