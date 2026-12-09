# EventX — Project Overview

## 1. Vision & Purpose

**EventX** is a production-oriented, scalable event ticket booking platform designed to handle high-concurrency ticket drops safely and reliably.

Customers discover events, inspect interactive seating maps, temporarily hold seats during checkout, complete payments, and receive asynchronous confirmations. Organizers create and manage venues, events, and ticket pricing tiers. Administrators govern platform operations, monitor revenue/booking activity, and audit critical actions.

## 2. The Core Engineering Problem

Standard CRUD applications fail under "flash-sale" ticket demand (for example, 50,000 users competing for 5,000 concert seats):

1. **Race Conditions & Double Booking**: Two requests checking `status === 'AVAILABLE'` simultaneously can both proceed to reserve the same seat unless serialized atomically at the database level.
2. **Abandoned Holds**: Users who select seats and close their browser must not lock inventory forever; holds must expire safely without clobbering already-confirmed bookings.
3. **Payment & Webhook Retries**: Network timeouts and duplicate payment provider webhooks must not charge a customer twice, confirm a booking twice, or leave a paid order unrecorded.
4. **Slow Side Effects Blocking Checkout**: Sending confirmation emails or updating secondary analytics must happen asynchronously so checkout stays fast and resilient to email/provider hiccups.

## 3. User Personas

| Role | Primary Goals |
| :--- | :--- |
| **Customer** (`CUSTOMER`) | Browse and search events, view live seat availability, hold seats atomically, pay safely, view booking history and tickets. |
| **Organizer** (`ORGANIZER`) | Create/manage venues and seating layouts, publish/cancel events, configure ticket tiers, inspect event bookings and analytics. |
| **Administrator** (`ADMIN`) | Manage users and roles, moderate events, inspect all bookings/payments/audit logs, monitor platform health and revenue. |

## 4. Architectural Philosophy

- **Modular Monolith First**: Enforce strict module boundaries (`auth`, `users`, `venues`, `events`, `inventory`, `bookings`, `payments`, `notifications`, `analytics`, `admin`) inside a single deployable backend before considering service extraction.
- **Correctness Over Premature Optimization**: PostgreSQL ACID transactions, row-level locks (`SELECT ... FOR UPDATE`), and unique constraints serve as the authoritative source of truth. Redis accelerates reads, TTL coordination, and rate limiting—never authoritative ticket ownership.
- **Reliability by Design**: Idempotency keys, signed webhook verification, transactional outbox + RabbitMQ dead-letter queues, and automated concurrency/load testing.

## 5. Project Success Criteria

The platform is complete only when end-to-end functionality, double-booking prevention under concurrency, payment failure/expiry recovery, async notifications, horizontal multi-instance scaling behind Nginx, observability (logs, metrics, dashboards), and k6 load tests are implemented, executed, and documented.
