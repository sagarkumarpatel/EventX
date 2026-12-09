# ADR-006: Horizontal Scaling & Consistency Trade-offs

- **Status**: Accepted
- **Date**: 2026-12-10

## Context
A single Node.js process is single-threaded for JavaScript execution and represents a single point of failure. Under 50,000 concurrent users, EventX must scale horizontally across multiple backend containers while preserving booking correctness.

## Decision
1. **Stateless API Instances Behind Nginx**:
   - `apps/api` stores zero in-memory session or lock state; all instances share PostgreSQL, Redis, and RabbitMQ.
   - Nginx load-balances across multiple `apps/api` replicas and handles health-checked routing.
2. **Resilience Controls**:
   - **PostgreSQL Connection Pooling**: Bounded pool sizes per instance so total connections stay within PostgreSQL `max_connections`.
   - **External Payment Guardrails**: Strict timeouts, exponential backoff with full jitter on transient 5xx/network errors, and a circuit breaker to fail fast during provider outages.
   - **Graceful Shutdown**: On `SIGTERM`, stop accepting new connections, finish in-flight requests, and close DB/Redis/RabbitMQ clients cleanly.
3. **Explicit Consistency Model**:
   - **Strong Consistency (Linearizable per row)**: Seat holds, booking confirmations, payments, and refunds via PostgreSQL transactions.
   - **Eventual Consistency**: Cached event listings/details (Redis TTL + invalidation), async notifications (Outbox + RabbitMQ), and read analytics (or optional read replicas later, where replication lag is acceptable for dashboards but **never** used for booking validation).

## Alternatives Considered
1. **Sticky Sessions + In-Memory Caching**: Prevents even load distribution and causes uneven cache invalidation across instances.
2. **Read Replicas for Booking Checks**: Replication lag could show a booked seat as available, increasing conflict failures; only analytics/catalog reads are candidates for replicas if needed.

## Trade-offs & Consequences
- **Pros**: Linear scaling for read and stateless API workloads; resilient to single-instance crashes and external payment slowdowns; clear separation between strong consistency (money & seats) and eventual consistency (UI caches & emails).
- **Cons**: Requires disciplined connection pool sizing and distributed rate limiting (via Redis) so multiple instances don't overwhelm PostgreSQL under traffic spikes.
