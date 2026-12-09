# EventX — Architecture & Database ER Diagrams

## 1. High-Level System Architecture

```mermaid
flowchart TB
    Client["Web Browser / Mobile Client (Next.js App Router)"]
    Proxy["Nginx Reverse Proxy and Load Balancer"]

    subgraph API["Stateless Express Modular Monolith Instances (apps/api)"]
        Middleware["Request ID, Pino Logger, Helmet, Rate Limiter, Auth/RBAC, Zod"]
        Modules["Modules: auth, users, venues, events, inventory, bookings, payments, analytics, admin"]
        OutboxRelay["Outbox Relay Worker and Expiry Cleanup Worker"]
    end

    subgraph Data["Data and Messaging Infrastructure"]
        PG[("PostgreSQL 16 (Authoritative ACID Store)")]
        Redis[("Redis 7 (Cache, Hold TTL, Rate Limits)")]
        RMQ["RabbitMQ 3.13 (Exchanges, Durable Queues, DLQ)"]
    end

    subgraph Workers["Async Consumers and External Services"]
        NotifyWorker["Notification Consumer (Idempotent Email/Alerts)"]
        PayProvider["External Payment Provider (Sandbox Adapter)"]
    end

    Client -->|HTTPS| Proxy
    Proxy -->|Round-Robin / Least-Conn| Middleware
    Middleware --> Modules
    Modules -->|ACID Transactions + Row Locks| PG
    Modules -->|Cache-Aside + Rate Limit + TTL| Redis
    Modules -->|Payment Intents and Refunds| PayProvider
    PayProvider -->|Signed Webhooks| Proxy
    OutboxRelay -->|Poll Unpublished Outbox Events| PG
    OutboxRelay -->|Publish Domain Events| RMQ
    RMQ -->|Consume with Ack / Retry / DLQ| NotifyWorker
```

---

## 2. Database Entity-Relationship (ER) Diagram

> **Design Rules**: All primary keys are `UUID`, all timestamps are `UTC`, and all monetary amounts are stored as integer minor currency units (`*_minor`, e.g., cents/paise).

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "has"
    users ||--o{ venues : "manages"
    users ||--o{ events : "organizes"
    users ||--o{ bookings : "places"
    users ||--o{ idempotency_keys : "owns"
    users ||--o{ audit_logs : "performs"

    venues ||--o{ venue_seats : "contains"
    venues ||--o{ events : "hosts"

    events ||--o{ event_seats : "allocates"
    venue_seats ||--o{ event_seats : "instantiated_as"

    bookings ||--o{ booking_items : "includes"
    event_seats ||--o{ booking_items : "reserved_in"
    bookings ||--o{ payments : "paid_by"

    users {
        uuid id PK
        string email UK
        string password_hash
        string full_name
        enum role "CUSTOMER | ORGANIZER | ADMIN"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    refresh_tokens {
        uuid id PK
        uuid user_id FK
        string token_hash UK
        uuid family_id
        timestamptz expires_at
        timestamptz revoked_at
        timestamptz created_at
    }

    venues {
        uuid id PK
        uuid owner_id FK
        string name
        string city
        string address
        int total_capacity
        timestamptz created_at
        timestamptz updated_at
    }

    venue_seats {
        uuid id PK
        uuid venue_id FK
        string section
        string row_label
        string seat_number
        string seat_category
        timestamptz created_at
    }

    events {
        uuid id PK
        uuid organizer_id FK
        uuid venue_id FK
        string title
        string slug UK
        text description
        string category
        string image_url
        enum status "DRAFT | PUBLISHED | CANCELLED"
        timestamptz starts_at
        timestamptz ends_at
        timestamptz created_at
        timestamptz updated_at
    }

    event_seats {
        uuid id PK
        uuid event_id FK
        uuid venue_seat_id FK
        enum status "AVAILABLE | HELD | BOOKED | BLOCKED"
        int price_minor
        string currency
        uuid held_by_booking_id
        timestamptz hold_expires_at
        int version
        timestamptz updated_at
    }

    bookings {
        uuid id PK
        uuid user_id FK
        uuid event_id FK
        enum status "PENDING_PAYMENT | CONFIRMED | CANCELLED | EXPIRED"
        int total_minor
        string currency
        timestamptz expires_at
        timestamptz confirmed_at
        timestamptz created_at
        timestamptz updated_at
    }

    booking_items {
        uuid id PK
        uuid booking_id FK
        uuid event_seat_id FK
        int unit_price_minor
        string currency
        timestamptz created_at
    }

    payments {
        uuid id PK
        uuid booking_id FK
        string provider
        string provider_payment_id UK
        enum status "PENDING | PROCESSING | SUCCEEDED | FAILED | REFUNDED"
        int amount_minor
        string currency
        string failure_reason
        timestamptz created_at
        timestamptz updated_at
    }

    idempotency_keys {
        uuid id PK
        uuid user_id FK
        string key
        string request_path
        string request_hash
        int response_status
        jsonb response_body
        timestamptz expires_at
        timestamptz created_at
    }

    webhook_events {
        uuid id PK
        string provider
        string provider_event_id UK
        string event_type
        jsonb payload
        string status
        timestamptz processed_at
        timestamptz created_at
    }

    outbox_events {
        uuid id PK
        string aggregate_type
        uuid aggregate_id
        string event_type
        jsonb payload
        enum status "PENDING | PUBLISHED | FAILED"
        int retry_count
        timestamptz published_at
        timestamptz created_at
    }

    audit_logs {
        uuid id PK
        uuid actor_id FK
        string action
        string target_type
        uuid target_id
        jsonb metadata
        string ip_address
        timestamptz created_at
    }
```

### Critical Unique Constraints & Indexes
- `venue_seats`: `UNIQUE (venue_id, section, row_label, seat_number)`
- `event_seats`: `UNIQUE (event_id, venue_seat_id)` — guarantees an event cannot create duplicate inventory for the same physical seat.
- `event_seats`: Index on `(event_id, status)` and `(status, hold_expires_at)` for fast seat map queries and expiry sweeps.
- `idempotency_keys`: `UNIQUE (user_id, key, request_path)`
- `webhook_events`: `UNIQUE (provider, provider_event_id)`
- `outbox_events`: Index on `(status, created_at)` for efficient outbox relay polling.
