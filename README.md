# EventX — Scalable Event Discovery & Ticket Booking Platform

**EventX** is a production-oriented, full-stack event discovery and seat-level ticket reservation platform built as a TypeScript monorepo (`apps/web`, `apps/api`, `packages/shared-types`). It is engineered around BookMyShow-style marketplace workflows: strict role separation (**Customer**, **Organizer**, **Admin**), race-safe seat reservation with a 10-minute temporary hold, payment-verified hold expiration, HMAC-signed webhook settlement with idempotency, transactional outbox messaging over RabbitMQ, Redis caching and rate limiting, automated 30-day data retention cleanup, and containerized multi-instance deployment behind Nginx with Prometheus/Grafana observability.

---

## Table of Contents

1. [Project Title and Overview](#1-project-title-and-overview)
2. [Project Introduction](#2-project-introduction)
3. [Problem Statement](#3-problem-statement)
4. [Proposed Solution](#4-proposed-solution)
5. [Key Features](#5-key-features)
6. [User Roles and Permissions](#6-user-roles-and-permissions)
7. [Technology Stack](#7-technology-stack)
8. [Technology Responsibilities](#8-technology-responsibilities)
9. [Project Modules](#9-project-modules)
10. [HLD and Architecture](#10-hld-and-architecture)
11. [System Architecture Diagram](#11-system-architecture-diagram)
12. [HLD Component Diagram](#12-hld-component-diagram)
13. [Database Architecture and ER Diagram](#13-database-architecture-and-er-diagram)
14. [Complete Application Workflows](#14-complete-application-workflows)
15. [API Architecture](#15-api-architecture)
16. [Security and Reliability](#16-security-and-reliability)
17. [Background Jobs and Data Retention](#17-background-jobs-and-data-retention)
18. [DevOps and Deployment](#18-devops-and-deployment)
19. [Project Folder Structure](#19-project-folder-structure)
20. [End-to-End Service Communication](#20-end-to-end-service-communication)
21. [Important Technical Concepts](#21-important-technical-concepts)
22. [EventX – Technical Interview Preparation](#22-eventx--technical-interview-preparation)
23. [Challenges and Engineering Decisions](#23-challenges-and-engineering-decisions)
24. [Future Improvements](#24-future-improvements)
25. [Setup and Installation Instructions](#25-setup-and-installation-instructions)

---

## 1. Project Title and Overview

**EventX** solves the core engineering challenges of high-concurrency online ticketing:

- **Zero double-booking / overselling** under concurrent seat contention using PostgreSQL transactions and deterministic row-level locking (`SELECT ... FOR UPDATE`).
- **Temporary seat holds** (`HELD` for 10 minutes) masked from public/customer views as `Unavailable` so customers never see internal reservation metadata.
- **Payment-verified expiry handling** so delayed payment confirmations are never dropped when a 10-minute hold timer lapses.
- **Strict RBAC & ownership isolation** separating Customer self-service, Organizer event/revenue management, and Admin platform governance.
- **Reliable async notifications & retention** using the Transactional Outbox pattern (`outbox_events` -> RabbitMQ -> `notifications`) and a daily `02:00 AM UTC` retention worker.

---

## 2. Project Introduction

### Simple Explanation
EventX is an online event ticketing marketplace—similar to BookMyShow or Ticketmaster—where:
- **Customers** browse upcoming concerts, theater shows, and conferences, pick exact seats on an interactive seat map, hold those seats for 10 minutes while paying, and receive booking confirmations and notifications.
- **Organizers** create venues and seating layouts, publish events, control seat pricing and blocked seats, track event-specific notifications, and monitor their gross revenue, refunds, and net revenue.
- **Admins** review Organizer onboarding requests, moderate events, approve/reject cancellation requests for paid events, monitor platform-wide bookings/payments/refunds/analytics, and inspect audit logs.

### Technically Detailed Explanation
EventX is structured as a **modular monolith** backend (`apps/api`, Node.js + Express + TypeScript) paired with a **Next.js 15 App Router** frontend (`apps/web`) and shared contract types (`packages/shared-types`). Persistent state lives in **PostgreSQL 16** accessed via **Prisma ORM** and parameterized raw SQL where explicit row-level locking (`FOR UPDATE`) or batched retention deletes are required. **Redis 7** provides distributed rate limiting, response caching, temporary hold key tracking, and distributed locking for scheduled jobs. **RabbitMQ 3.13** decouples domain state transitions from notification delivery via an **Outbox Relay Worker** and **Notification Consumer Worker**.

### 30-Second Elevator Pitch
> "EventX is a scalable event ticketing platform I built using Next.js, Express, TypeScript, PostgreSQL, Redis, and RabbitMQ. Unlike a basic CRUD listing app, it solves real ticketing concurrency and payment reliability problems: it prevents double-booking with PostgreSQL `FOR UPDATE` row locking and a 10-minute seat hold, masks internal `HELD` states from customers, verifies delayed payment confirmations before releasing expired holds, enforces strict Customer/Organizer/Admin data isolation, and runs background workers for outbox notifications and automated 30-day log retention."

---

## 3. Problem Statement

| Real-World Problem | Why It Occurs | How EventX Solves It | Module / Service | Technical Concepts |
|---|---|---|---|---|
| **Double-booking the last seat** | Two customers click Book Now at the same millisecond; naive read-then-write checks both see `AVAILABLE`. | Locks requested `event_seats` rows in sorted ID order inside a PostgreSQL transaction (`SELECT ... FOR UPDATE`). | `BookingRepository.createBookingAtomic` | ACID transactions, pessimistic row-level locking, deadlock prevention |
| **Seats stuck unavailable when checkout is abandoned** | A user closes the browser before paying. | Holds expire after 10 minutes (`hold_expires_at`); `BookingExpiryWorker` sweeps stale `PENDING_PAYMENT` bookings. | `BookingExpiryWorker`, `BookingRepository` | TTL timestamps, background sweepers, atomic state transitions |
| **Delayed payment confirmation after hold expiry** | Payment gateway settles slightly after the 10-minute hold window lapses. | Expiry worker verifies `PENDING`/`PROCESSING` payments with the gateway before releasing; late success confirms if available or auto-refunds if reallocated. | `BookingExpiryWorker`, `PaymentService` | Server-side verification, idempotent webhooks, compensating auto-refunds |
| **Duplicate bookings or charges from network retries** | Mobile/web clients retry `POST` requests on flaky networks. | Enforces `Idempotency-Key` header hashed with request payload (`idempotency_keys` table) + unique `provider_order_id` and `webhook_events(provider, provider_event_id)`. | `BookingRepository`, `PaymentRepository` | Request idempotency, SHA-256 payload fingerprinting, unique constraints |
| **Unverified users listing fake events** | Allowing arbitrary self-selected `ORGANIZER` roles at signup invites spam/fraud. | Public signup creates `CUSTOMER` only; users submit `OrganizerApplication` for Admin approval. | `OrganizerApplicationService`, `AdminService` | RBAC, least privilege, approval workflows |
| **Abrupt event deletion destroying customer payment history** | Deleting an event with paid bookings orphans financial records. | Paid events cannot be directly cancelled/deleted by organizers; require Admin cancellation review, trigger refunds (`REFUND_PENDING` -> `REFUNDED`), and archive events (`archived_at`) while preserving financial history. | `EventService`, `AdminService`, `PaymentService` | Soft archival, state machines, transaction-safe refunds |
| **Organizers seeing Admin or competitor data** | Unscoped queries leak platform-wide revenue or other organizers' events/notifications. | Backend queries enforce `organizerId = actor.id` on events, revenue, payment records, and notifications; cross-tenant queries return `403`. | `EventService`, `PaymentRepository`, `NotificationRepository` | Resource ownership checks, tenant-scoped SQL |
| **Unbounded growth of audit logs & notifications** | High-volume operational logs and emails bloat PostgreSQL tables over time. | Daily `02:00 AM UTC` retention worker deletes operational `audit_logs` and all `notifications` older than 30 days in batches while preserving financial/refund audit logs. | `RetentionCleanupWorker`, `RetentionRepository` | Batched deletes, UTC cutoffs, compliance retention filtering |

---

## 4. Proposed Solution

EventX implements a centralized, database-authoritative platform where:
1. **PostgreSQL is the single source of truth** for seat states (`AVAILABLE`, `HELD`, `BOOKED`, `BLOCKED`), booking states, payment states, and financial totals.
2. **Backend owns all pricing, state transitions, and authorization**—frontend selections only send `eventId` and `seatIds`; prices, totals, and ownership are computed/verified server-side.
3. **Asynchronous side effects** (booking/payment/cancellation emails) are written to `outbox_events` inside the same database transaction as the business update, then relayed to RabbitMQ so email delivery never blocks checkout or gets lost if RabbitMQ restarts.

---

## 5. Key Features

- **Customer Experience**: Email/password JWT auth with rotating refresh tokens, event search & filtering (`pg_trgm` trigram indexes + Redis cache), interactive seat map with real-time `Available` / `Booked` / `Unavailable` masking, 10-minute reservation countdown, checkout & payment verification, booking history, self-service cancellation/refunds, notifications, and "Become Organizer" application flow.
- **Organizer Workspace (3-Section Navigation)**:
  - **Add Events** (`/organizer`): Venue creation, batch venue seat generation, unused venue deletion, Cloudinary signed poster image upload, and draft event creation.
  - **My All Events** (`/organizer/events`): Searchable/filterable list of only the organizer's own events, pricing tier setup, seat blocking/unblocking, publishing, and cancellation / cancellation-request submission.
  - **Revenue** (`/organizer/revenue`): BookMyShow-style overview showing gross verified collections, completed refunds, net revenue, tickets sold, pending/failed refund tracking, event-wise breakdown, and paginated payment/refund records.
- **Admin Dashboard**:
  - **User & Organizer Governance** (`/admin`): Separate tabs for Customers, Organizer Requests (approve/reject), and Organizers (suspending an organizer revokes refresh tokens and auto-cancels their active events).
  - **Event Moderation & Event-Wise Management** (`/admin/events/[id]`): Overview, Bookings, Payments, Refunds, Notifications scoped to each event; cancellation request review; financial-clearance-checked event deletion/archival.
  - **Platform Analytics & Logs**: KPIs, revenue trends, occupancy metrics (Redis-cached), global payments, notifications, and audit logs.

---

## 6. User Roles and Permissions

| Capability | `CUSTOMER` | `ORGANIZER` | `ADMIN` |
|---|:---:|:---:|:---:|
| Browse published events & seat maps (with `HELD` masked as `Unavailable`) | Yes | Yes | Yes |
| Reserve seats, create payments, view own bookings & payments | Yes | Yes | Blocked in Admin UI (platform manager) |
| Apply to become Organizer (`/become-organizer`) | Yes | No | No |
| Create/manage own venues & seat layouts | No | Yes | No (strict BookMyShow separation) |
| Create, publish, price, block seats, & manage own events | No | Yes | Moderate/Cancel/Archive only |
| View Organizer Revenue & event-scoped payment/refund records | No | Yes (own events only) | No (uses Admin Global/Event views) |
| View Notifications | Own (`userId`) | Own + Own Events (`event.organizerId`) | Platform-wide |
| Approve/reject Organizer applications & Cancellation requests | No | No | Yes |
| Suspend users, view Audit Logs, Platform Analytics, Global Payments | No | No | Yes |

---

## 7. Technology Stack

| Layer | Technology | Version / Spec |
|---|---|---|
| **Monorepo & Package Manager** | pnpm Workspaces + TypeScript | pnpm `>=9.0.0`, TypeScript `5.9.3`, Node `>=20` (`22` in Docker/CI) |
| **Frontend** | Next.js (App Router), React, Tailwind CSS | Next.js `15.3.3`, React `19.1.0`, Tailwind CSS `3.4.17` |
| **Frontend State & Forms** | TanStack React Query, React Hook Form, Zod | `@tanstack/react-query 5.76.1`, `react-hook-form 7.56.4`, `zod 3.24.2` |
| **Backend API** | Express.js, Helmet, CORS, Compression, Pino | Express `4.21.2`, Pino `9.7.0` |
| **Database & ORM** | PostgreSQL (`pg_trgm`) + Prisma ORM | PostgreSQL `16-alpine`, Prisma `6.8.2` |
| **Caching, Rate Limiting & Locks** | Redis + `ioredis` + `express-rate-limit` | Redis `7-alpine`, `ioredis 5.6.1` |
| **Messaging** | RabbitMQ + `amqplib` (Transactional Outbox) | RabbitMQ `3.13-management-alpine`, `amqplib 0.10.8` |
| **Payments & Media** | `SandboxPaymentProvider` (HMAC-SHA256) + Cloudinary | Custom `PaymentProviderAdapter` + signed Cloudinary uploads |
| **Observability** | Prometheus (`prom-client`) + Grafana | `prom-client 15.1.3`, Prometheus `v2.55.1`, Grafana `11.5.2` |
| **Reverse Proxy & Containers** | Nginx + Docker / Docker Compose | `nginx:1.27-alpine`, multi-stage `api.Dockerfile` & `web.Dockerfile` |
| **Testing & Quality** | Vitest, Supertest, Testing Library, Playwright, ESLint, Prettier | Vitest `3.2.4`, Playwright `1.65.2` |

---

## 8. Technology Responsibilities

| Technology | Why It Is Used | What It Handles in EventX |
|---|---|---|
| **PostgreSQL 16** | Strong ACID guarantees, foreign keys, partial/composite indexes, and `FOR UPDATE` row locking. | Stores `users`, `refresh_tokens`, `venues`, `venue_seats`, `events`, `event_pricing_tiers`, `event_seats`, `bookings`, `booking_items`, `idempotency_keys`, `payments`, `webhook_events`, `audit_logs`, `outbox_events`, `notifications`, `organizer_applications`, and `event_cancellation_requests`. |
| **Prisma ORM** | Type-safe queries, schema migrations, and `$transaction` support with raw SQL escape hatches. | Executes standard CRUD/aggregations and runs raw `SELECT ... FOR UPDATE` (`BookingRepository`, `PaymentRepository`, `EventRepository`) and batched `DELETE` (`RetentionRepository`). |
| **Redis 7** | Sub-millisecond key-value operations, TTL expiry, and atomic `SET NX`. | Caches public event lists/details (`EventCacheCoordinator`) and admin analytics (`AnalyticsCacheCoordinator`), tracks distributed rate limits (`rate-limit.ts`), stores hold keys (`hold:booking:<id>`), and coordinates the daily retention lock (`retention:cleanup:daily-lock`). |
| **RabbitMQ 3.13** | Durable async queue decoupled from HTTP request/response latency. | Delivers domain events (`booking.confirmed`, `booking.cancelled`, `payment.refunded`, `event.cancelled`, etc.) from `OutboxRelayWorker` to `NotificationConsumerWorker` with retry/DLQ semantics. |
| **Next.js 15 + React Query** | App Router file-based routing, SSR/client hydration, and declarative server-state caching. | Powers customer, organizer (`/organizer`, `/organizer/events`, `/organizer/revenue`), and admin (`/admin`, `/admin/events/[id]`) UIs with automatic query invalidation and token-refresh-aware `apiFetch`. |
| **Express + Zod** | Lightweight HTTP routing, composable middleware pipeline, and runtime schema validation. | Handles `/api/v1/*` endpoints, JWT verification, RBAC guards, Zod request parsing, centralized `errorHandler`, and `/metrics` / `/ready` probes. |
| **JWT + bcryptjs** | Stateless short-lived access tokens (`15m`) paired with revocable rotating refresh cookies (`7d`). | Authenticates API requests (`authenticate.ts`) and detects refresh token reuse via `familyId` in `refresh_tokens`. |
| **Cloudinary (Signed Upload)** | Offloads binary poster storage from PostgreSQL and Node.js memory. | Backend generates short-lived HMAC signatures (`POST /api/v1/uploads/cloudinary-signature`); frontend uploads directly to Cloudinary and persists only the returned `imageUrl`. |
| **Prometheus + Grafana** | Pull-based operational metrics and pre-provisioned dashboards. | Tracks HTTP latency/status codes, cache hit/miss ratios, circuit breaker states, and instance health across `api-1` and `api-2`. |

---

## 9. Project Modules

### Customer Module
- **Frontend**: `/login`, `/register`, `/events`, `/events/[slug]`, `/bookings`, `/bookings/[id]`, `/payments`, `/notifications`, `/profile`, `/become-organizer`.
- **Backend**: `auth`, `users`, `events` (public read), `inventory` (masked seat read), `bookings`, `payments` (orders, verify, customer refund), `notifications`, `organizer-applications`.
- **Responsibilities**: Discovers published events, selects available seats (`SeatAvailabilityGrid`), holds seats for 10 minutes (`POST /api/v1/bookings`), initiates payment (`POST /api/v1/payments/orders`), tracks payment status, cancels bookings, and submits Organizer applications.

### Organizer Module
- **Frontend**: `/organizer` (**Add Events**), `/organizer/events` (**My All Events**), `/organizer/revenue` (**Revenue**), `OrganizerInventoryPanel`.
- **Backend**: `venues`, `uploads`, `events` (`mine`, `manage/:id`, `create`, `update`, `publish`, `cancel`, `cancel-request`), `inventory` (`pricing`, `seats/status`), `payments` (`/organizer/overview`, `/organizer/records`), `notifications` (scoped to `userId` or `event.organizerId`).
- **Responsibilities**: Creates venues/seats, uploads posters to Cloudinary, creates & publishes events, configures tier pricing, blocks/unblocks seats, cancels unpaid events or requests Admin cancellation for paid events, and views strictly isolated revenue/payment/refund/notification records.

### Admin Module
- **Frontend**: `/admin`, `/admin/events/[id]`, `AdminManagementTabs`, `AnalyticsOverviewSection`.
- **Backend**: `admin`, `analytics`, `organizer-applications` (admin review), `notifications` (platform-wide).
- **Responsibilities**: Separately manages Customers, Organizer Requests, and Organizers; moderates events; approves/rejects paid event cancellation requests; deletes/archives events only after financial clearance; inspects event-wise and platform-wide bookings, payments, refunds, notifications, analytics, and audit logs.

---

## 10. HLD and Architecture

EventX uses a **Modular Monolith** backend with a **Layered Architecture** inside each domain module:

1. **Client-Server & Reverse Proxy**: Next.js (`apps/web`) communicates over REST JSON (`/api/v1/*`) with Express (`apps/api`). In production Compose, Nginx routes `/api/*`, `/health`, `/ready`, `/metrics` to `api-1` / `api-2` and `/` to `web`.
2. **Presentation Layer (`apps/web`)**: App Router pages, React Query hooks, `apiFetch` with automatic `401` refresh-token retry, React Hook Form + Zod.
3. **API / Controller Layer (`*.routes.ts`, `*.controller.ts`)**: Parses HTTP params/query/body with Zod, invokes services, returns standardized `{ success, data, meta }` envelopes via `sendSuccess`.
4. **Cross-Cutting Middleware (`middleware/`)**: `requestIdMiddleware`, `pinoHttp`, `helmet`, `cors`, `compression`, `createRateLimiter` (Redis-backed, fail-open), `authenticate` / `optionalAuthenticate`, `requireRole`, `errorHandler`.
5. **Business Logic / Service Layer (`*.service.ts`)**: Enforces ownership (`assertCanManageEvent`), orchestrates cache invalidation, wraps external payment calls in `ResilientPaymentProvider` (timeout + circuit breaker), and coordinates multi-step workflows.
6. **Data Access Layer (`*.repository.ts`)**: Encapsulates Prisma queries, atomic transactions (`$transaction`), pessimistic row locks (`FOR UPDATE`), and outbox event insertion (`insertOutboxEventTx`).
7. **Background Workers (`server.ts`)**: `BookingExpiryWorker`, `OutboxRelayWorker`, `NotificationConsumerWorker`, and `RetentionCleanupWorker` run inside the API process lifecycle with graceful `SIGINT`/`SIGTERM` draining.

---

## 11. System Architecture Diagram

```mermaid
flowchart TB
    subgraph Users["User Clients"]
        C["Customer Browser"]
        O["Organizer Browser"]
        A["Admin Browser"]
    end

    subgraph Edge["Edge / Reverse Proxy"]
        NX["Nginx Reverse Proxy (Port 8080)"]
    end

    subgraph Frontend["Presentation Tier"]
        WEB["Next.js 15 App Router (apps/web :3000)"]
    end

    subgraph Backend["Backend Modular Monolith (apps/api :4000)"]
        MW["Middleware: RequestID, Helmet, CORS, RateLimit, Auth, RBAC"]
        CTRL["Controllers & Zod Validation"]
        SVC["Services: Auth, Event, Inventory, Booking, Payment, Admin, Analytics, Notification"]
        REPO["Repositories (Prisma + Raw SQL FOR UPDATE)"]
        WRK["Workers: BookingExpiry, OutboxRelay, NotificationConsumer, RetentionCleanup"]
    end

    subgraph Data["Data & Messaging Infrastructure"]
        PG[("PostgreSQL 16 (Primary DB + Outbox + AuditLogs)")]
        RD[("Redis 7 (Cache, RateLimit, Hold Keys, Locks)")]
        RMQ[("RabbitMQ 3.13 (Domain Events Queue)")]
    end

    subgraph External["External & Observability Services"]
        PGW["Payment Gateway Adapter (Sandbox HMAC / Resilient Wrapper)"]
        CLD["Cloudinary (Signed Poster Upload)"]
        EMAIL["EmailSender (LogEmailSender)"]
        OBS["Prometheus + Grafana (/metrics)"]
    end

    C & O & A --> NX
    NX --> WEB
    NX --> MW
    WEB -->|REST JSON + Cookies| MW
    MW --> CTRL --> SVC --> REPO
    REPO --> PG
    SVC --> RD
    SVC --> PGW
    PGW -->|Signed Webhook| CTRL
    WEB -->|Direct Signed Upload| CLD
    SVC -->|Sign Upload| CLD

    WRK -->|Poll Expired Holds / Retention| PG
    WRK -->|Outbox Publish| RMQ
    RMQ -->|Consume| WRK
    WRK --> EMAIL
    WRK -->|Verify Pending Payments| PGW
    WRK -->|Distributed Lock / Hold Keys| RD
    OBS -->|Scrape /metrics| Backend
```

**Component Responsibilities**:
- **Nginx**: Terminates client traffic in production Compose, routes `/api/*` across `api-1` and `api-2`, and serves `/` from `web`.
- **Next.js (`apps/web`)**: Renders role-specific portals and manages client state via TanStack Query.
- **Express (`apps/api`)**: Enforces security headers, rate limiting, JWT authentication, RBAC, business rules, and atomic DB transactions.
- **PostgreSQL 16**: Persists all transactional entities, outbox events, webhook deduplication logs, and audit logs.
- **Redis 7**: Accelerates event/analytics reads and coordinates rate limits and scheduled job locks.
- **RabbitMQ 3.13**: Buffers domain events between `OutboxRelayWorker` and `NotificationConsumerWorker`.

---

## 12. HLD Component Diagram

```mermaid
flowchart TD
    P["Presentation Layer (apps/web/src/app/*, components/*, lib/*-api.ts)"]
    C["API / Controller Layer (*.routes.ts, *.controller.ts, *.schema.ts)"]
    M["Auth & Authorization Middleware (authenticate.ts, authorize.ts, rate-limit.ts)"]
    S["Business Logic / Service Layer (*.service.ts)"]
    D["Data Access Layer (*.repository.ts)"]
    DB[("PostgreSQL 16 (prisma/schema.prisma)")]
    EXT["External Services: PaymentProviderAdapter, Cloudinary, Redis, RabbitMQ"]

    P -->|HTTP REST + Bearer JWT| M
    M -->|req.user + RBAC Verified| C
    C -->|Validated DTOs| S
    S -->|Domain Operations| D
    D -->|Prisma / SQL FOR UPDATE| DB
    S -->|Cache / Gateway / Signature| EXT
```

**Why Layers Are Separated**:
- **Controllers** never write SQL; they only parse/validate HTTP inputs and format responses.
- **Services** enforce cross-cutting domain invariants (ownership, state transitions, cache invalidation) independent of Express `Request`/`Response`.
- **Repositories** isolate Prisma/SQL transactions and row locking so concurrency guarantees are testable and localized.

---

## 13. Database Architecture and ER Diagram

### Key Tables & Design Highlights
- `users`: Stores `CUSTOMER`, `ORGANIZER`, `ADMIN` accounts, `is_active`, and bcrypt `password_hash`.
- `refresh_tokens`: Tracks `token_hash`, `family_id`, `revoked_at`, `replaced_by_id` for rotation and reuse detection.
- `venues` & `venue_seats`: Physical venue metadata owned by an Organizer (`owner_id`) and physical seat coordinates (`UNIQUE(venue_id, section, row_label, seat_number)`).
- `events`, `event_pricing_tiers`, `event_seats`: Event lifecycle (`DRAFT`, `PUBLISHED`, `CANCELLED`), `archived_at` soft-archival, category pricing, and per-event seat inventory (`UNIQUE(event_id, venue_seat_id)`, `held_by_booking_id`, `hold_expires_at`, `version`).
- `bookings` & `booking_items`: Reservation records (`PENDING_PAYMENT`, `CONFIRMED`, `REFUND_PENDING`, `CANCELLED`, `EXPIRED`) and seat line items (`UNIQUE(booking_id, event_seat_id)`).
- `payments` & `webhook_events`: Payment attempts (`UNIQUE(provider_order_id)`, `UNIQUE(provider_payment_id)`) and webhook deduplication (`UNIQUE(provider, provider_event_id)`).
- `idempotency_keys`: Deduplicates retryable mutations (`UNIQUE(user_id, key, request_path)`).
- `outbox_events` & `notifications`: Transactional outbox queue and persisted notification history (with `@@index([createdAt])` for fast 30-day cleanup).
- `audit_logs`: Immutable operational and financial compliance log (`@@index([createdAt])`).
- `organizer_applications` & `event_cancellation_requests`: Admin approval workflows.

```mermaid
erDiagram
    users ||--o{ refresh_tokens : has
    users ||--o{ venues : owns
    users ||--o{ events : organizes
    users ||--o{ bookings : places
    users ||--o{ payments : initiates
    users ||--o{ notifications : receives
    users ||--o{ audit_logs : performs
    users ||--o{ organizer_applications : submits
    users ||--o{ event_cancellation_requests : requests

    venues ||--o{ venue_seats : contains
    venues ||--o{ events : hosts

    events ||--o{ event_pricing_tiers : defines
    events ||--o{ event_seats : allocates
    events ||--o{ bookings : receives
    events ||--o{ notifications : scopes
    events ||--o{ event_cancellation_requests : tracks

    venue_seats ||--o{ event_seats : instantiates
    bookings ||--o{ booking_items : contains
    bookings ||--o{ event_seats : holds
    bookings ||--o{ payments : settles
    event_seats ||--o{ booking_items : booked_in
```

**Why Transactions, Indexes, and Constraints Matter**:
- `UNIQUE(event_id, venue_seat_id)` guarantees an event cannot instantiate duplicate inventory rows during concurrent publish.
- `@@index([status, holdExpiresAt])` on `event_seats` and `@@index([status, expiresAt])` on `bookings` keep expiry sweeps fast.
- `@@index([createdAt])` on `audit_logs` and `notifications` ensures the daily 30-day cleanup avoids full-table scans.
- `onDelete: Restrict` on financial/booking foreign keys prevents accidental deletion of customer payment history.

---

## 14. Complete Application Workflows

### Workflow A: User Authentication
1. **Register (`POST /api/v1/auth/register`)**: Validates input via Zod, hashes password with `bcryptjs`, creates `User` with hardcoded `UserRole.CUSTOMER` (ignoring any client-supplied role), issues short-lived JWT access token (`15m`) + `HttpOnly` refresh cookie (`7d`).
2. **Login (`POST /api/v1/auth/login`)**: Verifies `isActive` and password hash, stores SHA-256 `tokenHash` in `refresh_tokens` with a new `familyId`.
3. **Refresh (`POST /api/v1/auth/refresh`)**: Rotates refresh token; if an already-revoked token is replayed, the entire `familyId` is revoked to stop token theft.
4. **Protected Routes**: `authenticate` verifies Bearer JWT; `requireRole(...)` enforces `CUSTOMER`, `ORGANIZER`, or `ADMIN`.

### Workflow B: Event Creation
1. Organizer creates a venue (`POST /api/v1/venues`) and batch seats (`POST /api/v1/venues/:id/seats`).
2. Optional poster image: Frontend requests signature (`POST /api/v1/uploads/cloudinary-signature`), uploads directly to Cloudinary, and submits the returned `imageUrl` with `POST /api/v1/events` (`status = DRAFT`).
3. Organizer configures pricing tiers (`PUT /api/v1/events/:eventId/pricing`) and publishes (`POST /api/v1/events/:id/publish`).
4. `EventService.publishEvent` atomically copies `venue_seats` into `event_seats` (`AVAILABLE`), sets `status = PUBLISHED`, and invalidates Redis event caches.

### Workflow C: Customer Ticket Booking

```mermaid
flowchart TD
    S["Customer selects seats on /events/[slug]"] --> R["POST /api/v1/bookings with Idempotency-Key"]
    R --> TX["PostgreSQL Transaction Begins"]
    TX --> LK["SELECT ... FROM event_seats WHERE id IN (...) ORDER BY id FOR UPDATE"]
    LK --> CHK{"All seats AVAILABLE?"}
    CHK -- "No (HELD)" --> ERR1["409: This ticket is temporarily unavailable. Please try again shortly."]
    CHK -- "No (BOOKED/BLOCKED)" --> ERR2["409: Seat unavailable"]
    CHK -- "Yes" --> HLD["Update event_seats: status=HELD, held_by_booking_id, hold_expires_at=+10m"]
    HLD --> INS["Create Booking (PENDING_PAYMENT) + BookingItems + IdempotencyKey"]
    INS --> CMT["Commit Transaction + Set Redis hold key"]
    CMT --> PAY["Customer initiates Payment -> SUCCEEDED -> Seats become BOOKED"]
```

If the customer abandons checkout, after `expiresAt` (10 minutes) `BookingExpiryWorker` verifies any pending payment and safely releases seats back to `AVAILABLE`.

### Workflow D: Concurrent Ticket Booking

```mermaid
sequenceDiagram
    participant C1 as Customer 1
    participant C2 as Customer 2
    participant API as BookingRepository
    participant DB as PostgreSQL (event_seats)

    par Simultaneous Booking Requests for Last Seat
        C1->>API: POST /bookings (seat-99)
        C2->>API: POST /bookings (seat-99)
    end
    API->>DB: Tx1: SELECT ... FROM event_seats WHERE id='seat-99' FOR UPDATE
    Note over DB: Tx1 acquires exclusive row lock
    API->>DB: Tx2: SELECT ... FROM event_seats WHERE id='seat-99' FOR UPDATE (blocks waiting on lock)
    DB-->>API: Tx1 sees status=AVAILABLE -> updates status=HELD & commits
    Note over DB: Lock released; Tx2 resumes and reads committed HELD state
    DB-->>API: Tx2 sees status=HELD
    API-->>C1: 201 Created (Booking PENDING_PAYMENT, 10m hold)
    API-->>C2: 409 Conflict ("This ticket is temporarily unavailable. Please try again shortly.")
```

Frontend-only checks are insufficient because two browsers both render `Available` before either request reaches the server. PostgreSQL `FOR UPDATE` serializes access to the exact same row(s) in sorted `id` order (preventing deadlocks on multi-seat overlaps).

### Workflow E: Payment Processing

```mermaid
flowchart LR
    U["Customer clicks Pay"] --> ORD["POST /api/v1/payments/orders (Idempotency-Key)"]
    ORD --> SRV["Server computes amount from Booking.totalMinor & creates Payment (PENDING)"]
    SRV --> GW["PaymentProviderAdapter.createOrder"]
    GW --> WH["Signed Webhook POST /api/v1/webhooks/payments (or /verify)"]
    WH --> SIG["Verify HMAC-SHA256 Signature & Timestamp Tolerance"]
    SIG --> DEDUP["Insert webhook_events UNIQUE(provider, provider_event_id)"]
    DEDUP --> TX["Transaction: Lock Booking & Seats -> Payment=SUCCEEDED, Booking=CONFIRMED, Seats=BOOKED, Outbox=booking.confirmed"]
```

Frontend completion responses are never trusted blindly; settlement only happens after server-side signature verification (`verifyWebhookSignature`) or server-to-server `verifyPaymentWithProvider`.

### Workflow F: Delayed Payment Confirmation

```mermaid
flowchart TD
    EXP["BookingExpiryWorker finds expired PENDING_PAYMENT booking"] --> HAS{"Has PENDING or PROCESSING Payment?"}
    HAS -- "No" --> REL["Release seats -> AVAILABLE & Booking -> EXPIRED"]
    HAS -- "Yes" --> VER["PaymentService.verifyPendingPaymentBeforeExpiry calls Gateway API"]
    VER --> RES{"Gateway Status?"}
    RES -- "PENDING / Timeout / Error" --> KEEP["Keep Booking PENDING_PAYMENT & Seat HELD (do not release)"]
    RES -- "FAILED" --> FAIL["Mark Payment FAILED, Release seats -> AVAILABLE, Booking -> EXPIRED"]
    RES -- "SUCCEEDED" --> REC{"Seat still HELD/AVAILABLE for this booking?"}
    REC -- "Yes" --> CONF["Confirm Booking -> CONFIRMED & Seat -> BOOKED (LATE_PAYMENT_RECOVERED)"]
    REC -- "No (reallocated)" --> REF["Auto-refund Customer & log LATE_PAYMENT_AUTO_REFUNDED"]
```

### Workflow G: Event Cancellation and Refund

```mermaid
flowchart TD
    ORG["Organizer requests cancellation"] --> PAID{"Has confirmed paid bookings?"}
    PAID -- "No" --> DIR["POST /events/:id/cancel -> Event=CANCELLED, unpaid holds released"]
    PAID -- "Yes" --> REQ["POST /events/:id/cancel-request (reason) -> PENDING"]
    REQ --> ADM["Admin reviews at /admin"]
    ADM -- "Reject" --> REJ["Request=REJECTED, Event remains PUBLISHED"]
    ADM -- "Approve" --> APP["Transaction: Event=CANCELLED, Bookings=REFUND_PENDING/CANCELLED, Seats released"]
    APP --> GW["PaymentService.processRefundForPayment calls Gateway"]
    GW -- "Success" --> R1["Payment=REFUNDED, Audit=PAYMENT_REFUNDED, Outbox=payment.refunded"]
    GW -- "Failure" --> R2["Payment=REFUND_FAILED, Audit=PAYMENT_REFUND_FAILED, Outbox=payment.refund_failed"]
```

All customer bookings, payment rows, and refund statuses (`REFUND_PENDING`, `REFUNDED`, `REFUND_FAILED`) remain preserved.

### Workflow H: Notifications and Audit Logs

```mermaid
flowchart LR
    TX["Domain Transaction (Booking/Payment/Cancel)"] --> OB["Insert outbox_events (PENDING)"]
    TX --> AL["Insert audit_logs"]
    OB --> REL["OutboxRelayWorker publishes to RabbitMQ"]
    REL --> CON["NotificationConsumerWorker"]
    CON --> DBN["Insert notifications (event_id, user_id) + EmailSender"]
    DBN --> VIS{"Visibility Scope"}
    VIS -->|Customer| VC["userId = actor.id"]
    VIS -->|Organizer| VO["userId = actor.id OR event.organizerId = actor.id"]
    VIS -->|Admin| VA["Platform-wide"]
    AL & DBN --> RET["RetentionCleanupWorker (Daily 02:00 AM UTC): Delete >30d batches (preserve financial AuditLogs)"]
```

### Workflow I: Organizer Revenue

```mermaid
flowchart LR
    OR["Organizer opens /organizer/revenue"] --> API["GET /api/v1/payments/organizer/overview & /records"]
    API --> AUTH["authenticate + requireRole(ORGANIZER)"]
    AUTH --> OWN["Assert event.organizerId = actor.id (403 on cross-organizer eventId)"]
    OWN --> CALC["Aggregate Payments: Gross (SUCCEEDED/REFUND*) - Completed Refunds (REFUNDED) = Net Revenue"]
    CALC --> UI["Render Overall KPIs, Event-wise Table, Paginated Payment & Refund Records"]
```

Admin platform revenue (`/api/v1/admin/payments` and `/api/v1/analytics/*`) remains completely separate and inaccessible to Organizers (`403 Forbidden`).

---

## 15. API Architecture

All API routes are mounted under `/api/v1` (except health/metrics also mounted at `/`).

### Authentication & Users
| Method | Endpoint | Purpose | Access Role |
|---|---|---|---|
| `POST` | `/api/v1/auth/register` | Register a new `CUSTOMER` account | Public (Auth rate-limited) |
| `POST` | `/api/v1/auth/login` | Authenticate & issue JWT + refresh cookie | Public (Auth rate-limited) |
| `POST` | `/api/v1/auth/refresh` | Rotate refresh token & issue new access JWT | Public (Cookie) |
| `POST` | `/api/v1/auth/logout` | Revoke refresh token & clear cookie | Public |
| `GET` | `/api/v1/users/me` | Get authenticated user profile | Authenticated |
| `PATCH` | `/api/v1/users/me` | Update own profile | Authenticated |
| `GET` | `/api/v1/users` | List platform users | `ADMIN` |

### Events, Venues, Inventory & Uploads
| Method | Endpoint | Purpose | Access Role |
|---|---|---|---|
| `GET` | `/api/v1/events` | Search/filter published events (cached) | Public |
| `GET` | `/api/v1/events/popular` | List popular published events | Public |
| `GET` | `/api/v1/events/:idOrSlug` | Public event details | Public |
| `GET` | `/api/v1/events/mine` | List & search organizer's own events | `ORGANIZER` |
| `GET` | `/api/v1/events/manage/:id` | Get managed event (ownership checked) | `ORGANIZER` |
| `POST` | `/api/v1/events` | Create draft event | `ORGANIZER` |
| `PATCH` | `/api/v1/events/:id` | Update draft/published event | `ORGANIZER` |
| `POST` | `/api/v1/events/:id/publish` | Initialize `event_seats` & publish event | `ORGANIZER` |
| `POST` | `/api/v1/events/:id/cancel` | Direct cancel (if 0 paid bookings) | `ORGANIZER` |
| `POST` | `/api/v1/events/:id/cancel-request` | Submit paid event cancellation request | `ORGANIZER` |
| `GET` | `/api/v1/events/:eventId/seats` | Seat map (`HELD` masked for public/customer) | Public / Optional Auth |
| `PUT` | `/api/v1/events/:eventId/pricing` | Set category pricing tiers | `ORGANIZER` |
| `PATCH` | `/api/v1/events/:eventId/seats/status` | Block/unblock available seats | `ORGANIZER` |
| `GET` | `/api/v1/venues/mine` | List organizer's own venues | `ORGANIZER` |
| `POST` / `PATCH` / `DELETE` | `/api/v1/venues` / `/:id` | Create/update/delete unused venue | `ORGANIZER` |
| `POST` | `/api/v1/venues/:id/seats` | Batch add venue seats | `ORGANIZER` |
| `POST` | `/api/v1/uploads/cloudinary-signature` | Generate signed Cloudinary upload params | `ORGANIZER` |

### Bookings, Payments, Refunds & Webhooks
| Method | Endpoint | Purpose | Access Role |
|---|---|---|---|
| `POST` | `/api/v1/bookings` | Atomically hold seats (`Idempotency-Key`) | Authenticated |
| `GET` | `/api/v1/bookings` | List caller's own bookings | Authenticated |
| `GET` | `/api/v1/bookings/:id` | Get booking details (owner/admin) | Authenticated |
| `POST` | `/api/v1/bookings/:id/cancel` | Cancel unpaid/confirmed booking | Authenticated |
| `POST` | `/api/v1/payments/orders` | Create server-priced payment order | Authenticated |
| `GET` | `/api/v1/payments` | List caller's own customer payments | Authenticated |
| `GET` | `/api/v1/payments/organizer/overview` | Organizer overall & event-wise revenue | `ORGANIZER` |
| `GET` | `/api/v1/payments/organizer/records` | Organizer event-scoped payment/refund records | `ORGANIZER` |
| `GET` | `/api/v1/payments/:id` / `/:id/verify` | Get or server-verify payment status | Authenticated |
| `POST` | `/api/v1/payments/:id/refund` | Initiate idempotent refund | Authenticated |
| `POST` | `/api/v1/payments/:id/sandbox-complete` | Non-production sandbox webhook trigger | Authenticated |
| `POST` | `/api/v1/webhooks/payments` | Receive HMAC-signed gateway webhooks | Gateway (HMAC verified) |

### Organizer Applications, Notifications, Admin & Analytics
| Method | Endpoint | Purpose | Access Role |
|---|---|---|---|
| `POST` / `GET` | `/api/v1/organizer-applications` / `/me` | Submit or view own organizer application | Authenticated |
| `GET` / `PATCH` | `/api/v1/admin/organizer-applications` / `/:id/review` | List/approve/reject organizer applications | `ADMIN` |
| `GET` | `/api/v1/notifications` | Role-scoped notifications | Authenticated |
| `GET` / `PATCH` | `/api/v1/admin/users` / `/:id` | List users & suspend/update roles | `ADMIN` |
| `GET` / `PATCH` / `DELETE` | `/api/v1/admin/events` / `/:id/status` / `/:id` | List all events, moderate, or archive/delete | `ADMIN` |
| `GET` | `/api/v1/admin/events/:id/overview` | Event-wise overview metrics | `ADMIN` |
| `GET` | `/api/v1/admin/bookings` / `payments` / `notifications` / `audit-logs` | Platform-wide management lists | `ADMIN` |
| `GET` / `PATCH` | `/api/v1/admin/event-cancellation-requests` / `/:id/review` | Review paid event cancellation requests | `ADMIN` |
| `GET` | `/api/v1/analytics/overview` / `trends` / `events` | Cached platform analytics & trends | `ADMIN` |
| `GET` | `/health`, `/ready`, `/metrics` | Liveness, readiness, and Prometheus metrics | Public / Internal |

---

## 16. Security and Reliability

- **Password Hashing**: `bcryptjs` with configurable `BCRYPT_ROUNDS` (`12` default).
- **JWT & Rotating Refresh Cookies**: Access JWT (`15m`), `HttpOnly` refresh cookie (`7d`) stored hashed (`SHA-256`) with reuse family revocation.
- **RBAC & Ownership Enforcement**: `requireRole(...)` middleware plus repository/service ownership checks (`event.organizerId === actor.id`, `booking.userId === actor.id`).
- **Input Validation**: Strict `zod` schemas on every API route and frontend form.
- **HTTP Security & Rate Limiting**: `helmet()`, strict `CORS_ORIGIN`, `compression()`, `1mb` JSON limit, Redis-backed rate limiters (`rl:auth:`, `rl:write:`).
- **Payment Integrity**: Raw body HMAC-SHA256 signature verification, replay tolerance (`PAYMENT_WEBHOOK_TOLERANCE_SECONDS`), `webhook_events` unique deduplication, server-side pricing, and `ResilientPaymentProvider` timeout + circuit breaker.
- **Idempotency**: `Idempotency-Key` header stored with SHA-256 request body hash to prevent duplicate bookings or payment orders on retries.
- **Error Handling**: Centralized `errorHandler` maps domain errors (`AppError` subclasses) and hides internal stack traces in production.

---

## 17. Background Jobs and Data Retention

All background workers start in `apps/api/src/server.ts` and drain cleanly on `SIGINT`/`SIGTERM`:

1. **`BookingExpiryWorker`** (`apps/api/src/modules/bookings/booking-expiry.worker.ts`): Runs every `HOLD_EXPIRY_SWEEP_INTERVAL_MS` (`15s`), verifies any `PENDING`/`PROCESSING` payments with the gateway, and releases unconfirmed expired holds.
2. **`OutboxRelayWorker`** (`apps/api/src/modules/notifications/outbox-relay.worker.ts`): Polls `outbox_events` (`2s`) and publishes domain events to RabbitMQ with exponential backoff.
3. **`NotificationConsumerWorker`** (`apps/api/src/modules/notifications/notification-consumer.worker.ts`): Consumes RabbitMQ messages idempotently (`UNIQUE(outbox_event_id)`), creates `notifications` rows, and sends emails via `EmailSender`.
4. **`RetentionCleanupWorker`** (`apps/api/src/modules/retention/retention-cleanup.worker.ts`):
   - **Schedule**: Automatically runs once daily at **02:00 AM UTC** (`computeDelayUntilNextUtcRun`).
   - **Concurrency Safety**: Protected by an in-process `inFlightRun` guard and an optional Redis distributed lock (`retention:cleanup:daily-lock`) so scaled API instances do not overlap.
   - **Retention Policy**: Queries PostgreSQL UTC `NOW()`, computes a 30-day cutoff, and deletes in batches (`500` rows per batch) using `created_at` indexes:
     - Deletes operational `audit_logs` older than 30 days while **preserving** financial/compliance actions (`PAYMENT_REFUNDED`, `PAYMENT_REFUND_FAILED`, `LATE_PAYMENT_AUTO_REFUNDED`, `LATE_PAYMENT_RECOVERED`).
     - Deletes `notifications` older than 30 days across all statuses (`PENDING`, `SENT`, `FAILED`).
     - Never deletes `users`, `events`, `bookings`, `payments`, or refund records.

---

## 18. DevOps and Deployment

- **Development Infrastructure (`docker-compose.yml`)**: Runs PostgreSQL (`5433:5432`), Redis (`6379`), and RabbitMQ (`5672`, management UI `15672`) with persistent volumes and healthchecks.
- **Production / Scaled Stack (`docker-compose.prod.yml`, `docker-compose.scale.yml`)**:
  - `migrate` job (`api.Dockerfile` target `migrator`) runs `prisma migrate deploy` before API containers start.
  - `api-1` and `api-2` (`api.Dockerfile` target `runtime`) run non-root with `cap_drop: [ALL]` and `no-new-privileges:true`.
  - `web` (`web.Dockerfile`) builds Next.js standalone runtime.
  - `nginx` (`nginx:1.27-alpine`) load-balances `/api/*` across `api-1` and `api-2` and routes `/` to `web`.
  - `prometheus` scrapes `/metrics` from API instances; `grafana` visualizes the pre-provisioned `eventx-overview.json` dashboard.
- **CI/CD (`.github/workflows/ci.yml`)**: Runs Prisma generate, `@eventx/shared-types` build, TypeScript typecheck, ESLint, Prettier check, workspace build, Vitest unit/component tests, PostgreSQL/Redis/RabbitMQ integration tests, Playwright E2E tests, and Docker production image build verification.

```mermaid
flowchart LR
    Internet["Client Traffic"] --> Nginx["Nginx Container (:8080)"]
    Nginx -->|"/"| Web["Next.js Web Container (:3000)"]
    Nginx -->|"/api/*"| API1["API Instance 1 (:4000)"]
    Nginx -->|"/api/*"| API2["API Instance 2 (:4000)"]
    API1 & API2 --> PG[("PostgreSQL 16 + Volume")]
    API1 & API2 --> RD[("Redis 7 + Volume")]
    API1 & API2 --> RMQ[("RabbitMQ 3.13 + Volume")]
    Prom["Prometheus (:9090)"] -->|Scrape /metrics| API1 & API2
    Graf["Grafana (:3001)"] --> Prom
```

---

## 19. Project Folder Structure

```text
EventX/
├── .github/workflows/ci.yml            # GitHub Actions CI pipeline
├── docker-compose.yml                  # Local dev Postgres, Redis, RabbitMQ
├── docker-compose.prod.yml             # Production Nginx, api-1/2, web, Prometheus, Grafana
├── docker-compose.scale.yml            # Multi-instance scaling compose config
├── prisma/
│   ├── schema.prisma                   # PostgreSQL schema, enums, indexes, relations
│   └── migrations/                     # Versioned SQL migrations
├── packages/shared-types/src/          # Shared TypeScript DTOs & enums across web & api
├── apps/api/src/
│   ├── app.ts                          # Express app wiring, middleware, routers
│   ├── server.ts                       # Server bootstrap, workers, graceful shutdown
│   ├── config/env.ts                   # Zod-validated environment configuration
│   ├── infrastructure/                 # Prisma, Redis, RabbitMQ, Cache, Metrics, Readiness
│   ├── middleware/                     # Auth JWT, RBAC, Rate Limit, Error Handler, Request ID
│   └── modules/                        # auth, users, venues, events, inventory, bookings,
│                                       # payments, notifications, analytics, admin,
│                                       # organizer-applications, uploads, retention
├── apps/web/src/
│   ├── app/                            # Next.js App Router pages (customer, /organizer/*, /admin/*)
│   ├── components/                     # Navbar, SeatAvailabilityGrid, OrganizerInventoryPanel, Admin tabs
│   ├── lib/                            # apiFetch client & typed module API wrappers
│   └── providers/                      # AuthProvider & QueryProvider
├── infrastructure/
│   ├── docker/                         # api.Dockerfile & web.Dockerfile
│   ├── nginx/                          # nginx.conf & nginx.prod.conf
│   └── monitoring/                     # Prometheus & Grafana configs/dashboards
└── tests/
    ├── e2e/                            # Playwright end-to-end specs
    └── load/                           # Load/contention test scripts
```

---

## 20. End-to-End Service Communication

```mermaid
sequenceDiagram
    actor Cust as Customer
    participant Web as Next.js (apps/web)
    participant API as Express API (apps/api)
    participant RD as Redis 7
    participant PG as PostgreSQL 16
    participant GW as Payment Gateway
    participant RMQ as RabbitMQ 3.13
    actor Org as Organizer
    actor Adm as Admin

    Cust->>Web: Browse /events & open event
    Web->>API: GET /api/v1/events & /seats
    API->>RD: Check event cache
    RD-->>API: Cache miss/hit
    API->>PG: Fetch event & mask HELD seats -> BLOCKED
    API-->>Web: Public event & Available/Booked/Unavailable seats

    Cust->>Web: Select seat & click Book
    Web->>API: POST /api/v1/bookings (Idempotency-Key)
    API->>PG: Tx: SELECT ... FOR UPDATE -> HELD (10m) + Booking (PENDING_PAYMENT)
    API-->>Web: 201 Created

    Cust->>Web: Proceed to payment
    Web->>API: POST /api/v1/payments/orders
    API->>GW: Create order (ResilientPaymentProvider)
    GW-->>API: Order created
    GW->>API: POST /api/v1/webhooks/payments (HMAC-signed)
    API->>PG: Deduplicate webhook -> Payment=SUCCEEDED, Booking=CONFIRMED, Seat=BOOKED, Outbox=PENDING

    API->>RMQ: OutboxRelayWorker publishes booking.confirmed
    RMQ->>API: NotificationConsumerWorker inserts Notification & logs email

    Org->>Web: Open /organizer/revenue & /notifications
    Web->>API: GET /payments/organizer/overview & /notifications
    API->>PG: Query records scoped to organizerId
    API-->>Web: Organizer-only revenue & notifications

    Adm->>Web: Open /admin
    Web->>API: GET /admin/payments & /analytics/overview
    API-->>Web: Platform-wide metrics & audit logs
```

---

## 21. Important Technical Concepts

1. **Client-Server Architecture**: Clear separation between browser UI (`apps/web`) and stateless HTTP API (`apps/api`).
2. **REST APIs**: Resource-oriented `/api/v1/*` endpoints with standard HTTP verbs and status codes (`200`, `201`, `400`, `401`, `403`, `404`, `409`, `429`).
3. **Layered Architecture**: `Controller -> Service -> Repository -> Database` inside every module.
4. **Authentication vs Authorization**: `authenticate` verifies *who* you are (JWT); `requireRole` + ownership checks verify *what* you can access.
5. **RBAC**: Enforced via `UserRole` (`CUSTOMER`, `ORGANIZER`, `ADMIN`) on backend routes, never just hidden in UI.
6. **Database Normalization & Relationships**: Separate `venues`/`venue_seats` templates from per-event `event_seats` and `booking_items`.
7. **Database Transactions & ACID**: Multi-row updates (hold creation, publish seat generation, payment settlement, cancellation) commit or roll back atomically.
8. **Race Conditions & Concurrency Control**: Simultaneous requests for the same seat are serialized using PostgreSQL `SELECT ... FOR UPDATE`.
9. **Row-Level Locking**: Sorting seat IDs before `FOR UPDATE` prevents deadlocks when two users reserve overlapping seats in opposite order.
10. **Temporary Reservation / Hold Mechanism**: `HELD` + `hold_expires_at` gives payers 10 minutes without blocking inventory permanently.
11. **Webhooks**: Asynchronous gateway callbacks signed with HMAC-SHA256 confirm payments reliably even if the user closes the browser.
12. **Idempotency**: `Idempotency-Key` + `webhook_events` unique constraints make retries and duplicate webhooks safe.
13. **Payment Verification**: Server-side `verifyPaymentWithProvider` is consulted before expiring holds or when synchronizing uncertain payments.
14. **Refund Lifecycle**: Explicit states (`REFUND_PENDING` -> `REFUNDED` / `REFUND_FAILED`) ensure financial accuracy and retryability.
15. **Transactional Outbox & Background Jobs**: `outbox_events` + RabbitMQ decouple notifications; scheduled workers handle expiry and retention.
16. **Data Retention**: Rolling 30-day batched cleanup trims operational logs/notifications while protecting financial/compliance audit trails.
17. **Docker & Containerization**: Multi-stage Dockerfiles (`migrator`, `api`, `web`) ensure reproducible builds and parity across environments.
18. **Environment-Based Configuration**: Zod (`env.ts`) validates required secrets and URLs at startup, failing fast on misconfiguration.

---

## 22. EventX – Technical Interview Preparation

### A. 30-Second Project Explanation
> "I built **EventX**, a scalable event ticketing platform using Next.js, TypeScript, Express, PostgreSQL, Redis, and RabbitMQ. It supports Customers, Organizers, and Admins with strict role-based data isolation. Its core engineering focus is correctness under concurrency: it uses PostgreSQL row-level locking (`FOR UPDATE`) and a 10-minute hold window to prevent double-booking, verifies delayed payment confirmations before releasing expired holds, processes notifications reliably via a Transactional Outbox and RabbitMQ, and enforces automated 30-day data retention."

### B. 2-Minute Project Explanation
> "EventX solves the reliability and concurrency challenges of online ticket booking platforms like BookMyShow. A naive booking app breaks under concurrent traffic—two users can book the same seat, payments can arrive after a hold expires, or event cancellations can orphan customer payment history.
>
> In EventX, the frontend is Next.js 15 with TanStack Query, and the backend is a modular monolith in Express + TypeScript backed by PostgreSQL, Redis, and RabbitMQ. When a customer selects seats, `BookingRepository` starts a PostgreSQL transaction, sorts seat IDs to avoid deadlocks, locks the rows with `FOR UPDATE`, transitions seats from `AVAILABLE` to `HELD` for 10 minutes, and enforces `Idempotency-Key` deduplication. Public APIs mask `HELD` seats as `Unavailable` so internal hold metadata is never leaked.
>
> For payments, `PaymentService` verifies HMAC-signed webhooks and deduplicates them in `webhook_events`. Crucially, our `BookingExpiryWorker` never blindly releases an expired hold—it checks `verifyPendingPaymentBeforeExpiry` with the gateway first, confirming late successful payments or auto-refunding if the seat was already reallocated.
>
> We also enforce strict marketplace separation: Organizers have dedicated **Add Events**, **My All Events**, and **Revenue** views scoped strictly by `organizerId`, while Admins manage platform onboarding, paid event cancellation approvals, financial-clearance event deletion, analytics, and audit logs. Finally, a daily `02:00 AM UTC` retention worker cleans up >30-day notifications and operational audit logs in batches while preserving financial records."

### C. Architecture Explanation
> "EventX follows a **Layered Modular Monolith** architecture. We chose a modular monolith over premature microservices so multi-table invariants—like locking `event_seats`, creating `bookings`, and inserting `outbox_events`—happen inside a single ACID PostgreSQL transaction without distributed 2PC overhead. Each domain module has `routes -> controller -> service -> repository`, while Redis handles read caching, rate limiting, and worker locks, and RabbitMQ handles async notification delivery."

### D. Important Technical Questions and Answers

1. **Why did you choose a modular monolith instead of microservices?**
   Because seat reservation, payment settlement, and outbox insertion need strict ACID atomicity across tables. A modular monolith keeps domain boundaries clean while avoiding distributed transaction complexity, and Nginx + `api-1`/`api-2` still lets us scale horizontally.
2. **Why PostgreSQL?**
   Seat inventory requires relational integrity (`UNIQUE(event_id, venue_seat_id)`), multi-table foreign keys, and pessimistic row locking (`SELECT ... FOR UPDATE`), which PostgreSQL handles natively.
3. **How does your booking system work end-to-end?**
   Customer selects seats -> `POST /api/v1/bookings` locks rows `FOR UPDATE`, creates `PENDING_PAYMENT` booking + `HELD` seats (10m) -> `POST /api/v1/payments/orders` creates `PENDING` payment -> webhook/verification confirms `SUCCEEDED`, `CONFIRMED`, `BOOKED` -> outbox triggers notification.
4. **How do you prevent double booking?**
   Inside `prisma.$transaction`, `createBookingAtomic` locks requested `event_seats` rows with `SELECT ... FOR UPDATE`. The second concurrent transaction waits for the lock, then reads `status = HELD` and fails with `409 Conflict`.
5. **What happens if two customers book the last ticket simultaneously?**
   One acquires the PostgreSQL row lock first, reserves the seat as `HELD`, and commits; the second resumes after commit, sees `HELD`, and receives `"This ticket is temporarily unavailable. Please try again shortly."`
6. **What is a race condition, and why aren't frontend checks enough?**
   A race condition occurs when outcome depends on timing of concurrent requests. Two browsers can both load `AVAILABLE` before either clicks Book, so concurrency control must live in database locks.
7. **Why do you sort seat IDs before locking?**
   If User A requests `[seat-1, seat-2]` and User B requests `[seat-2, seat-1]`, locking in inconsistent order causes a circular wait deadlock. Sorting IDs guarantees a global lock acquisition order.
8. **Why is a temporary `HELD` state required?**
   Payment takes seconds to minutes. Holding seats for 10 minutes gives the customer time to pay without losing their seats, while ensuring abandoned checkouts don't block seats forever.
9. **Why do you mask `HELD` from customers?**
   Customers only need to know whether a seat is `Available`, `Booked`, or `Unavailable`. Hiding `HELD`, `heldByBookingId`, and `holdExpiresAt` prevents leaking another user's checkout state or hold timing.
10. **What happens if a customer closes the browser during payment?**
    If they don't pay, `BookingExpiryWorker` releases the hold after 10 minutes. If they already submitted payment to the gateway, the server-to-server webhook (`POST /api/v1/webhooks/payments`) still confirms the booking asynchronously.
11. **What happens when payment confirmation is delayed past 10 minutes?**
    `BookingExpiryWorker` calls `PaymentService.verifyPendingPaymentBeforeExpiry` before releasing. If `PENDING`, it keeps the hold safely; if `SUCCEEDED`, it recovers/confirms the booking (or auto-refunds if reallocated); only `FAILED` or unpaid holds are released.
12. **Why do you use webhooks instead of trusting the frontend?**
    Frontend redirects can be spoofed or dropped if the browser closes. Webhooks are server-to-server callbacks verified with HMAC-SHA256 signatures and timestamp tolerance.
13. **How do you prevent duplicate payment processing?**
    `Idempotency-Key` prevents duplicate order creation; `UNIQUE(provider, provider_event_id)` in `webhook_events` deduplicates webhook replays; and `FOR UPDATE` on the payment row prevents concurrent settlement races.
14. **How does refund processing work?**
    Paid cancellations transition payments to `REFUND_PENDING`, call `PaymentProviderAdapter.refundPayment`, and update to `REFUNDED` only on gateway confirmation (or `REFUND_FAILED` on error, preserving records for retry).
15. **How do Admin and Organizer permissions differ?**
    Strict BookMyShow separation: Organizers create venues, events, and view only their own revenue/notifications (`organizerId` scoped). Admins never create events; they manage users, approvals, moderation, paid cancellation approvals, and platform-wide financials.
16. **How do you calculate Organizer event revenue?**
    Gross revenue sums `amountMinor` of verified paid statuses (`SUCCEEDED`, `REFUNDED`, `REFUND_PENDING`, `REFUND_FAILED`), excluding `PENDING`/`FAILED`. Net revenue subtracts only completed `REFUNDED` amounts and explicitly notes platform fees/taxes are not deducted.
17. **How do you handle notifications reliably?**
    Using the Transactional Outbox pattern (`outbox_events` -> `OutboxRelayWorker` -> RabbitMQ -> `NotificationConsumerWorker` -> `notifications` with `UNIQUE(outbox_event_id)`).
18. **Why do you use the Transactional Outbox pattern?**
    If you write to PostgreSQL and then publish to RabbitMQ outside the transaction, a crash between them loses the notification. Writing `outbox_events` in the same DB transaction guarantees at-least-once delivery.
19. **Why do you delete old audit logs and notifications after 30 days?**
    Operational audit logs and notification records grow rapidly and consume storage/index overhead. Rolling 30-day batched cleanup keeps tables lean without blocking live traffic.
20. **Why are financial audit logs and payment records NOT deleted?**
    Payment/booking/refund history and financial audit actions (`PAYMENT_REFUNDED`, `PAYMENT_REFUND_FAILED`, `LATE_PAYMENT_AUTO_REFUNDED`, `LATE_PAYMENT_RECOVERED`) are required for customer history, accounting, disputes, and legal compliance.
21. **How do you prevent the daily cleanup job from running twice in scaled deployments?**
    `RetentionCleanupWorker` combines an in-process `inFlightRun` guard with a Redis distributed lock (`SET retention:cleanup:daily-lock ... PX ... NX`).
22. **How does Redis improve performance and reliability?**
    Caches hot public event queries and admin analytics with explicit invalidation on mutations, backs distributed rate limiters, and fails open if Redis is temporarily unreachable.
23. **How do you protect against brute-force or abusive API traffic?**
    Dedicated Redis-backed rate limiters on `/api/v1/auth` (`30` req / 15m) and write endpoints (`/bookings`, `/payments`, `/organizer-applications`, `60` req / 1m).
24. **What happens if the payment gateway is slow or down?**
    `ResilientPaymentProvider` enforces `EXTERNAL_CALL_TIMEOUT_MS` and trips a circuit breaker (`CIRCUIT_BREAKER_FAILURE_THRESHOLD`) to fail fast without exhausting API worker threads.
25. **How does Docker help in deployment?**
    Multi-stage Dockerfiles (`api.Dockerfile`, `web.Dockerfile`) produce minimal, reproducible images, run Prisma migrations in an init container (`migrate`), and enforce non-root `cap_drop: ALL` runtime security.
26. **How would you scale EventX further?**
    Add PostgreSQL read replicas for public event browsing, partition `event_seats` / `audit_logs` by time/event, scale `api` replicas behind Nginx, and run dedicated worker replicas separate from HTTP pods.
27. **What happens if the backend server restarts?**
    `server.ts` traps `SIGINT`/`SIGTERM`, stops accepting new requests, drains in-flight connections and workers (`bookingExpiryWorker.stop()`, `retentionCleanupWorker.stop()`, etc.), and persistent state in PostgreSQL/Redis/RabbitMQ survives restart cleanly.
28. **How do you handle API errors consistently?**
    Typed `AppError` subclasses (`BadRequestError`, `ConflictError`, `ForbiddenError`, `NotFoundError`) + Zod errors are formatted by `errorHandler` with request IDs and sanitized in production.
29. **How do you handle file uploads securely without storing binaries in Postgres?**
    Backend signs short-lived upload parameters using `CLOUDINARY_API_SECRET`; the browser uploads directly to Cloudinary and sends only the HTTPS URL to the API.
30. **What would you improve next?**
    Implement a live Stripe/Razorpay `PaymentProviderAdapter`, wire a real SMTP/SES `EmailSender`, add WebSocket/SSE live seat map updates, and add a dedicated dead-letter replay UI for failed outbox/webhook events.

### E. Explain One Complete Booking Internally (Spoken Walkthrough)
> "When a customer clicks **Book Now** on `/events/[slug]`, the browser sends `POST /api/v1/bookings` with `eventId`, `seatIds`, and an `Idempotency-Key` header. First, `authenticate` validates the JWT and `apiWriteRateLimiter` checks Redis. Next, `BookingRepository.createBookingAtomic` opens a PostgreSQL transaction, checks `idempotency_keys` for replays, sorts `seatIds`, and runs `SELECT ... FOR UPDATE` on `event_seats`. If all seats are `AVAILABLE`, it sets them to `HELD` with a 10-minute `hold_expires_at`, computes the total from `event_pricing_tiers` on the server, creates a `PENDING_PAYMENT` booking and `booking_items`, and commits. Then the customer calls `POST /api/v1/payments/orders` to create a `PENDING` payment record. When the gateway calls `POST /api/v1/webhooks/payments`, `PaymentService` verifies the HMAC-SHA256 signature, inserts into `webhook_events` to prevent duplicate processing, locks the booking and seats, marks the payment `SUCCEEDED`, marks the booking `CONFIRMED`, updates the seats to `BOOKED`, and writes a `booking.confirmed` row to `outbox_events`. Finally, `OutboxRelayWorker` publishes that event to RabbitMQ, and `NotificationConsumerWorker` persists the notification and dispatches the confirmation email."

### F. Challenges and Engineering Decisions
- **Concurrent Booking**: Solved via PostgreSQL `FOR UPDATE` + deterministic seat ID ordering + `Idempotency-Key` table.
- **Delayed Payment vs Hold Expiry**: Solved by coupling `BookingExpiryWorker` with `PaymentService.verifyPendingPaymentBeforeExpiry` and automatic compensating refunds if a seat was already reallocated.
- **Role-Based Data Isolation**: Enforced at SQL/Prisma `WHERE` clauses (`organizerId`) across events, venues, notifications, and payment/revenue endpoints rather than UI filtering.
- **Financial Accuracy**: Revenue explicitly separates verified paid collections, completed refunds (`REFUNDED`), pending/failed refunds, and pending/failed payment attempts.
- **Background Cleanup**: Implemented in `RetentionCleanupWorker` without extra scheduler libraries, using UTC database timestamps, batch deletes, and Redis distributed locking.

---

## 24. Future Improvements

- **Live Payment Gateway Adapter**: Implement a `StripePaymentProvider` (or Razorpay) implementing `PaymentProviderAdapter` alongside `SandboxPaymentProvider` (already anticipated by `PAYMENT_PROVIDER` enum in `env.ts`).
- **Production Email Provider**: Implement an SMTP / SendGrid / AWS SES `EmailSender` replacing `LogEmailSender`.
- **Real-Time Seat Updates**: Push seat state transitions (`AVAILABLE` <-> `BOOKED`/`Unavailable`) over WebSockets or Server-Sent Events.
- **Platform Fee & Settlement Ledger**: Add platform commission/tax rules and organizer payout settlement tracking on top of gross/net revenue.
- **Dedicated Worker Process**: Split `BookingExpiryWorker`, `OutboxRelayWorker`, `NotificationConsumerWorker`, and `RetentionCleanupWorker` into a standalone worker container entry point for independent scaling.

---

## 25. Setup and Installation Instructions

### Prerequisites
- Node.js `>=20` (`22` recommended)
- `pnpm >=9`
- Docker & Docker Compose

### Local Development Setup
1. **Install dependencies**:
   ```bash
   pnpm install
   ```
2. **Configure environment**:
   ```bash
   cp .env.example .env
   ```
   *(Update `CLOUDINARY_*` credentials in `.env` if testing image uploads.)*
3. **Start PostgreSQL, Redis, and RabbitMQ**:
   ```bash
   pnpm infra:up
   ```
4. **Generate Prisma client & apply migrations**:
   ```bash
   pnpm db:generate
   pnpm db:migrate
   ```
5. **Build shared types & start dev servers** (API on `:4000`, Web on `:3000`):
   ```bash
   pnpm --filter @eventx/shared-types build
   pnpm dev
   ```
6. **Run checks and tests**:
   ```bash
   pnpm typecheck
   pnpm lint
   pnpm format:check
   pnpm test
   ```

### Production Compose Deployment
```bash
cp .env.production.example .env.production
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```
Access the unified stack through Nginx at `http://localhost:8080`, Prometheus at `http://localhost:9090`, and Grafana at `http://localhost:3001`.
