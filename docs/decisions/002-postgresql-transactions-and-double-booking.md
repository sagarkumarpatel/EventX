# ADR-002: PostgreSQL, ACID Transactions & Double-Booking Prevention

- **Status**: Accepted
- **Date**: 2026-12-10

## Context
During high-demand ticket drops (e.g., 5,000 seats with 50,000 concurrent users), multiple requests attempt to reserve the same seats simultaneously. Any race condition between reading availability and writing a hold causes double booking or overselling.

## Decision
Use **PostgreSQL 16** as the sole authoritative transactional datastore, enforcing booking correctness with:
1. **ACID Database Transactions**: Multi-step seat validation, hold assignment, booking creation, and outbox insertion commit atomically or roll back completely.
2. **Pessimistic Row-Level Locking (`SELECT ... FOR UPDATE`)**: Lock target `event_seats` rows in **ascending UUID order** (`ORDER BY id ASC`) before verifying availability and updating status (`AVAILABLE -> HELD`).
3. **Database Constraints**:
   - `UNIQUE (event_id, venue_seat_id)` on `event_seats` prevents duplicate inventory rows.
   - Monetary values stored as integer minor currency units (`price_minor`, `total_minor`).

## Alternatives Considered
1. **NoSQL Document Store (e.g., MongoDB)**: Lacks natural multi-table relational integrity across `venues -> venue_seats -> event_seats -> bookings -> booking_items -> payments`.
2. **Application-Level In-Memory Locks**: Fails completely once multiple backend instances run behind a load balancer.
3. **Optimistic Locking Only (Version Column)**: Under extreme contention on a single popular seat, 99% of concurrent threads fail after doing work and retry in tight loops. Pessimistic `FOR UPDATE` (or `FOR UPDATE NOWAIT` / `SKIP LOCKED` where appropriate) serializes contention cleanly at the row level.

## Trade-offs & Consequences
- **Pros**: Mathematically prevents double booking even under heavy concurrency across multiple API instances; deterministic lock ordering eliminates multi-seat circular deadlocks.
- **Cons**: Contended rows serialize briefly while holding row locks; therefore, **transactions must stay short** (never call external payment APIs or email services inside a `FOR UPDATE` transaction).
