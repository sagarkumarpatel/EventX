# EventX — Asynchronous Outbox, RabbitMQ & Notification Flows

## 1. Transactional Outbox Relay & Idempotent Consumer Flow

```mermaid
sequenceDiagram
    autonumber
    participant API as Express API / Payment or Booking Service
    participant DB as PostgreSQL 16 (outbox_events + notifications)
    participant Relay as OutboxRelayWorker
    participant RMQ as RabbitMQ (eventx.events -> notifications.queue)
    participant Consumer as NotificationConsumerWorker
    participant Mail as EmailSender

    Note over API,DB: Atomic domain state mutation + outbox write
    API->>DB: BEGIN Tx: Update booking/payment + INSERT outbox_events (PENDING)
    DB-->>API: COMMIT
    API-->>API: Return HTTP response immediately (no mail latency)

    loop Every OUTBOX_POLL_INTERVAL_MS
        Relay->>DB: SELECT ... FROM outbox_events WHERE status=PENDING FOR UPDATE SKIP LOCKED
        Relay->>DB: Advance next_retry_at lease (30s) & COMMIT short Tx
        Relay->>RMQ: ConfirmChannel publish (persistent: true, routingKey=eventType)
        RMQ-->>Relay: Broker ACK confirm
        Relay->>DB: Update outbox_events status = PUBLISHED
    end

    RMQ->>Consumer: Deliver message (prefetch=10, manual ack)
    Consumer->>DB: INSERT notifications ON CONFLICT(outbox_event_id) DO NOTHING / FOR UPDATE

    alt Notification already SENT
        Consumer-->>RMQ: channel.ack(msg) [duplicate suppressed]
    else Claimed for delivery
        Consumer->>Mail: send(email)
        Mail-->>Consumer: OK
        Consumer->>DB: Update notifications status = SENT, sent_at = NOW()
        Consumer-->>RMQ: channel.ack(msg)
    end
```

---

## 2. Retry Queue & Dead-Letter Queue (DLQ) Topology

```mermaid
flowchart LR
    Relay["OutboxRelayWorker"] -->|booking.*, payment.*| EventsEx["eventx.events (Topic Exchange)"]
    EventsEx -->|booking.*, payment.*, notifications.retry| MainQ["notifications.queue"]
    MainQ -->|prefetch + manual ack| Consumer["NotificationConsumerWorker"]

    Consumer -->|Success or duplicate SENT| Ack["channel.ack"]
    Consumer -->|Retryable error, retry <= MAX| RetryQ["notifications.retry.queue (Per-msg TTL)"]
    RetryQ -->|TTL expires via DLX| EventsEx

    Consumer -->|Exhausted retries or non-retryable| DlxEx["eventx.dlx (Direct Exchange)"]
    MainQ -->|Reject/nack requeue=false| DlxEx
    DlxEx -->|notifications.dlq| DLQ["notifications.dlq"]
```
