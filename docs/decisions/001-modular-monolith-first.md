# ADR-001: Modular Monolith First

- **Status**: Accepted
- **Date**: 2026-12-10

## Context
EventX spans 10 logical domains (`auth`, `users`, `venues`, `events`, `inventory`, `bookings`, `payments`, `notifications`, `analytics`, `admin`). A common temptation is to split these into 10 separate microservices immediately.

## Decision
Build the backend (`apps/api`) as a **modular monolith** with strict module boundaries:
- Each module owns its routes, controllers, services, repositories, validation schemas, types, and tests.
- Modules communicate exclusively through exported service interfaces—never by importing another module's internal repository or mutating another module's database tables directly.

## Alternatives Considered
1. **Microservices from Day 1**: Separate deployments, databases, and HTTP/gRPC contracts per domain.
   - *Rejected because*: Reserving a seat, creating a booking, recording an idempotency key, and writing an outbox event would require distributed sagas or two-phase commits across services, dramatically increasing operational complexity and failure modes before core product logic is even proven.
2. **Unstructured Layered Monolith**: Shared `controllers/`, `services/`, `models/` folders with no domain boundaries.
   - *Rejected because*: Quickly degrades into spaghetti coupling where `payments` directly updates `event_seats`, making testing and future extraction painful.

## Trade-offs & Consequences
- **Pros**: Single ACID PostgreSQL transaction spans `inventory`, `bookings`, and `outbox_events`; zero inter-service network latency; simple local debugging and CI.
- **Cons**: All modules share one process/deployment unit and runtime scaling profile initially (mitigated by stateless horizontal scaling of `apps/api` and cleanly extracting hot modules like `notifications` workers or `payments` later if needed).
