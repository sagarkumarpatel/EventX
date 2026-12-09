# ADR-004: RabbitMQ & Transactional Outbox Pattern

- **Status**: Accepted
- **Date**: 2026-12-10

## Context
Confirming a booking or expiring a reservation must trigger side effects such as sending confirmation emails, updating secondary projections, or notifying users. Calling external SMTP/email providers synchronously inside the checkout HTTP request increases latency and fails the booking if the email provider is down.

## Decision
Use **RabbitMQ 3.13** paired with the **Transactional Outbox Pattern**:
1. Inside the same PostgreSQL transaction that commits a booking confirmation, payment update, or expiration, insert an event row into `outbox_events` (`status = 'PENDING'`).
2. A background **outbox relay** polls pending rows, publishes messages to durable RabbitMQ exchanges/queues, and marks them `PUBLISHED`.
3. Consumers use **manual acknowledgements**, **idempotency checks**, **retry queues with backoff**, and **Dead-Letter Queues (DLQs)** for messages that exceed max retries.

## Alternatives Considered
1. **Direct Fire-and-Forget Publish to RabbitMQ After DB Commit**:
   - *Rejected because*: If the process crashes or RabbitMQ is unreachable between `COMMIT` and `channel.publish()`, the event is permanently lost ("dual-write problem").
2. **Synchronous HTTP/Email Calls During Checkout**:
   - *Rejected because*: Slow external APIs hold DB/HTTP resources and degrade checkout reliability.
3. **Redis Pub/Sub**:
   - *Rejected because*: Redis Pub/Sub is fire-and-forget with no persistence, acknowledgements, or built-in DLQ routing if a consumer is offline.

## Trade-offs & Consequences
- **Pros**: Guarantees at-least-once delivery without dual-write inconsistencies; checkout latency stays independent of email delivery; failed jobs are inspectable and replayable from DLQs.
- **Cons**: At-least-once delivery means a message can be delivered more than once after a crash before ack—so **every RabbitMQ consumer must be idempotent**.
