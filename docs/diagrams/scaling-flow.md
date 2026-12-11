# EventX — Horizontal Scaling & Resilience Flows

## 1. Nginx Load-Balanced Multi-Instance Architecture

```mermaid
flowchart LR
    Clients["Clients (Browser / Mobile / k6)"] -->|HTTP + X-Forwarded-For| Nginx["Nginx Reverse Proxy (:8080)"]

    Nginx -->|Round-Robin + keepalive| Api1["API Instance 1 (api-1, pool <= 15)"]
    Nginx -->|Round-Robin + keepalive| Api2["API Instance 2 (api-2, pool <= 15)"]

    Api1 -->|Lua Rate Limit + Cache| Redis[("Redis 7")]
    Api2 -->|Lua Rate Limit + Cache| Redis

    Api1 -->|ACID Tx + SKIP LOCKED| Postgres[("PostgreSQL 16")]
    Api2 -->|ACID Tx + SKIP LOCKED| Postgres

    Api1 -->|Outbox Confirm / Consume| RabbitMQ["RabbitMQ 3.13"]
    Api2 -->|Outbox Confirm / Consume| RabbitMQ
```

---

## 2. Payment Adapter Circuit Breaker & Retry Flow

```mermaid
stateDiagram-v2
    [*] --> CLOSED
    CLOSED --> CLOSED : Success or 4xx client error
    CLOSED --> OPEN : Transient failures >= CIRCUIT_BREAKER_FAILURE_THRESHOLD
    OPEN --> OPEN : Fast-fail 503 while now - openedAt < resetTimeoutMs
    OPEN --> HALF_OPEN : Reset timeout elapsed (1 probe allowed)
    HALF_OPEN --> CLOSED : Recovery probe succeeds
    HALF_OPEN --> OPEN : Recovery probe fails
```

---

## 3. Graceful Shutdown & Rolling Drain Sequence

```mermaid
sequenceDiagram
    autonumber
    participant Signal as SIGINT / SIGTERM
    participant Server as Express Server (api-N)
    participant Ready as GET /ready
    participant Workers as Expiry / Outbox / Consumer Workers
    participant Infra as RabbitMQ / Prisma / Redis

    Signal->>Server: Deliver shutdown signal
    Server->>Server: draining = true
    Ready-->>Server: Return 503 status draining
    Server->>Server: server.close() + closeIdleConnections()
    Note over Server: Finish active HTTP requests without dropping sockets
    Server->>Workers: stop() workers and drain in-flight tasks
    Workers-->>Server: Workers drained cleanly
    Server->>Infra: Close RabbitMQ, Prisma, and Redis clients
    Server-->>Signal: process.exit(0)
```
