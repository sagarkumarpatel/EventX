# ADR-003: Redis Role & Cache Consistency Boundaries

- **Status**: Accepted
- **Date**: 2026-12-10

## Context
Read traffic (browsing events, checking details) vastly outnumbers write traffic (checkout), and repeated API requests across multiple Express instances require shared rate limiting and fast temporary hold tracking.

## Decision
Use **Redis 7** strictly for:
1. **Cache-Aside for Read-Heavy Catalog Data**: Published event listings and event detail payloads with short TTLs and explicit invalidation when events are updated, published, or cancelled.
2. **Distributed Rate Limiting**: Shared counters across all `apps/api` instances (especially on auth and booking endpoints).
3. **Ephemeral Hold Metadata / Fast-Path Expiry Signals**: Tracking temporary hold TTLs without treating Redis as authoritative seat ownership.

## Alternatives Considered
1. **Redis as Primary Seat Lock / Source of Truth (e.g., Redlock alone)**:
   - *Rejected because*: Redis is an in-memory store with async persistence/eviction risks. If a Redis node restarts, experiences a clock jump, or evicts a key before PostgreSQL confirms, two users could hold/book the same seat.
2. **No Cache (All Reads Hit PostgreSQL)**:
   - *Rejected because*: 50,000 concurrent users refreshing event detail pages would saturate DB connections and CPU before even reaching checkout.

## Trade-offs & Consequences
- **Pros**: Sub-millisecond catalog reads; protects PostgreSQL from read storms and brute-force traffic; works seamlessly across horizontally scaled API instances.
- **Cons**: Cached event availability or metadata can be briefly stale (eventual consistency for display), so **authoritative seat availability is always re-verified inside PostgreSQL** when creating a hold. If Redis goes down, catalog reads degrade gracefully to PostgreSQL rather than corrupting bookings.
