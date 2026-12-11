# EventX — Asynchronous Messaging & Notifications API Reference (v1)

Base URL: `/api/v1`

EventX decouples transaction-critical booking and payment workflows from email/notification dispatch using the **Transactional Outbox Pattern**, durable **RabbitMQ** queues, and an **idempotent consumer worker** backed by PostgreSQL (`outbox_events` and `notifications`).

Customer-facing HTTP requests return immediately once the primary PostgreSQL transaction commits—notification rendering and dispatch happen asynchronously in the background.

---

## Domain Events Published via Outbox (`outbox_events`)

All domain events below are inserted into `outbox_events` **inside the same ACID PostgreSQL transaction** as the triggering state change:

| `eventType` / `routingKey` | Producer | Trigger |
| :--- | :--- | :--- |
| `booking.confirmed` | `PaymentRepository.processWebhookEventAtomic` | Payment succeeds and seats lock as `BOOKED` (includes `lateRecovered: boolean`) |
| `booking.expired` | `BookingRepository.expireStaleBookingsBatch` | Reservation hold expires (`PENDING_PAYMENT -> EXPIRED`) and seats release to `AVAILABLE` |
| `payment.succeeded` | `PaymentRepository.processWebhookEventAtomic` | Gateway settlement confirms payment (`Payment -> SUCCEEDED`) |
| `payment.failed` | `PaymentRepository.markPaymentFailedFromVerification`, `processWebhookEventAtomic` | Payment declined/failed at gateway (`Payment -> FAILED`) |
| `payment.refunded` | `PaymentRepository.finalizeRefundAtomic` | Manual refund or automatic late-payment refund finalized (`Payment -> REFUNDED`) |

---

## RabbitMQ Topology (`apps/api/src/infrastructure/rabbitmq.ts`)

| Component | Type / Name | Configuration & Routing |
| :--- | :--- | :--- |
| Main Exchange | `eventx.events` (`topic`, durable) | Receives `booking.*`, `payment.*`, and `notifications.retry` |
| Dead-Letter Exchange | `eventx.dlx` (`direct`, durable) | Receives rejected/exhausted messages routed to `notifications.dlq` |
| Primary Queue | `notifications.queue` (durable) | Bound to `eventx.events` (`booking.*`, `payment.*`, `notifications.retry`); DLX -> `eventx.dlx` (`notifications.dlq`) |
| Delayed Retry Queue | `notifications.retry.queue` (durable) | Holds retried messages using per-message `expiration` (`NOTIFICATION_RETRY_DELAY_MS`); DLX -> `eventx.events` (`notifications.retry`) |
| Dead-Letter Queue | `notifications.dlq` (durable) | Bound to `eventx.dlx` (`notifications.dlq`) for operator inspection and replay |

Using per-message `expiration` on `notifications.retry.queue` rather than a fixed queue-level `x-message-ttl` avoids AMQP `PRECONDITION_FAILED` conflicts across environments and test configurations.

---

## Relay & Consumer Delivery Guarantees

1. **Outbox Relay (`OutboxRelayWorker`)**:
   - Claims due `PENDING` rows with `SELECT ... FOR UPDATE SKIP LOCKED` inside a short transaction and extends `next_retry_at` by a 30-second visibility lease (`CLAIM_VISIBILITY_LEASE_MS`) so multiple API instances never double-claim a batch without holding PostgreSQL locks during RabbitMQ I/O.
   - Publishes over an `amqplib` `ConfirmChannel` with `persistent: true`, marking rows `PUBLISHED` only after broker publish confirmation.
   - On RabbitMQ outage, records `last_error` and schedules exponential backoff (`retryDelayMs * 2^(retryCount - 1)`) up to `maxRetries` before transitioning exhausted outbox rows to `FAILED`.

2. **Idempotent Consumer (`NotificationConsumerWorker` + `NotificationRepository`)**:
   - Uses a dedicated consumer channel with `prefetch(10)` and explicit manual `ack` / `nack`.
   - Enforces at-most-once email delivery per event via PostgreSQL `UNIQUE (outbox_event_id)` using `INSERT ... ON CONFLICT (outbox_event_id) DO NOTHING RETURNING id` followed by `FOR UPDATE` when a prior record exists (avoiding PostgreSQL `25P02` aborted-transaction errors).
   - Duplicate deliveries matching an already-`SENT` notification are skipped and acknowledged cleanly.
   - Transient `EmailSender` errors record the failure and republish to `notifications.retry.queue` with `x-retry-count + 1` until `NOTIFICATION_MAX_RETRIES` is exceeded, at which point the DB row transitions to `FAILED` and the worker calls `channel.nack(msg, false, false)` to move the message into `notifications.dlq`.
   - Non-retryable errors (malformed JSON/envelope or deleted recipient user `NonRetryableNotificationError`) bypass retry loops and go straight to `notifications.dlq`.

---

## Notification Endpoints (`/api/v1/notifications`)

### `GET /api/v1/notifications`

Lists paginated notification delivery records (`EMAIL`) for the authenticated user (`ADMIN` sees notifications across all users).

- **Headers**:
  - `Authorization: Bearer <accessToken>` (required)
- **Query Params**:
  - `status?`: `PENDING | SENT | FAILED`
  - `page?`: positive integer (default `1`)
  - `limit?`: `1..50` (default `20`)
- **Responses**: `200 OK` (`NotificationDto[]` with `PaginationMeta`), `400`, `401`

---

## Environment Configuration

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `OUTBOX_POLL_INTERVAL_MS` | `2000` | Polling interval in ms for `OutboxRelayWorker` |
| `NOTIFICATION_MAX_RETRIES` | `3` | Maximum consumer retries before routing to `notifications.dlq` |
| `NOTIFICATION_RETRY_DELAY_MS` | `5000` | Per-message TTL delay in ms inside `notifications.retry.queue` and base outbox backoff |

---

## Dead-Letter Queue (DLQ) Operations & Recovery Runbook

### 1. Triage Dead-Lettered Messages
- **Via API (`ADMIN`)**: Query failed records via `GET /api/v1/notifications?status=FAILED` to view `id`, `outboxEventId`, `eventType`, `recipientEmail`, `attemptCount`, and `errorMessage`.
- **Via PostgreSQL**:
  - Inspect terminal notification failures: `SELECT id, outbox_event_id, event_type, error_message, attempt_count FROM notifications WHERE status = 'FAILED' ORDER BY updated_at DESC;`
  - Inspect failed outbox relays (if RabbitMQ was unreachable past `maxRetries`): `SELECT id, event_type, retry_count, last_error FROM outbox_events WHERE status = 'FAILED' ORDER BY created_at DESC;`
- **Via RabbitMQ Management UI**: Open `http://localhost:15672` (local Docker Compose) and inspect messages queued in `notifications.dlq` (`Get messages` with `Nack message requeue true` so inspection does not drop them).

### 2. Fix Underlying Cause
- **Email provider outage / credentials error**: Restore mail transport health before replaying messages.
- **Malformed payload or deleted user**: Verify user existence or mark stale test/orphaned DLQ entries as acknowledged (`Ack`).

### 3. Safe Replay Protocol
- **Replaying `notifications.dlq` to `notifications.queue`**:
  - Move/shovel messages from `notifications.dlq` back to `eventx.events` using their original `eventType` routing key (clearing/resetting the `x-retry-count` header to `0`).
  - Because `NotificationRepository.prepareDelivery` checks `UNIQUE (outbox_event_id)`, any notification already marked `SENT` will automatically deduplicate without double-sending, while `FAILED` records reset cleanly to `PENDING` and re-attempt delivery.
- **Replaying `outbox_events` stuck in `FAILED`**:
  - Reset status to `PENDING`, `retry_count = 0`, `next_retry_at = NOW()` for the targeted `outbox_events.id` rows; `OutboxRelayWorker` will claim and publish them on the next poll cycle.
