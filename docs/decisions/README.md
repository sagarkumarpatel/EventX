# Architecture Decision Records (ADRs)

This directory captures the core engineering decisions behind **EventX**, including alternatives considered, trade-offs, and interview-ready explanations.

| ADR | Title | Topics Covered |
| :--- | :--- | :--- |
| [001](./001-modular-monolith-first.md) | Modular Monolith First | Why modular monolith over immediate microservices, extraction path |
| [002](./002-postgresql-transactions-and-double-booking.md) | PostgreSQL, ACID Transactions & Double-Booking Prevention | Why PostgreSQL, why transactions, row-level locking, deadlock prevention |
| [003](./003-redis-role-and-tradeoffs.md) | Redis Role & Cache Consistency Boundaries | Why Redis, caching, TTL signals, rate limiting, why Redis is not source of truth |
| [004](./004-rabbitmq-and-transactional-outbox.md) | RabbitMQ & Transactional Outbox Pattern | Why RabbitMQ, durable queues, DLQs, transactional outbox consistency |
| [005](./005-idempotency-and-payment-recovery.md) | Idempotency & Payment Failure Recovery | Request/webhook idempotency, payment retries, late-payment recovery |
| [006](./006-horizontal-scaling-and-consistency.md) | Horizontal Scaling & Consistency Trade-offs | Stateless API scaling behind Nginx, pooling, circuit breakers, consistency model |
| [007](./007-read-replicas-and-circuit-breaker.md) | Circuit Breaker Resilience & Deferring Read Replicas | `ResilientPaymentProvider`, `SKIP LOCKED` vs Redlock, read-replica lag trade-offs |
