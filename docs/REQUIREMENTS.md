# EventX — Functional & Non-Functional Requirements

## 1. User Roles & Permissions (RBAC Matrix)

| Capability | Public | Customer | Organizer | Admin |
| :--- | :---: | :---: | :---: | :---: |
| Register / Login / Refresh / Logout | Yes | Yes | Yes | Yes |
| Browse, search, filter published events | Yes | Yes | Yes | Yes |
| View venue & event seat availability | Yes | Yes | Yes | Yes |
| Manage own profile | No | Yes | Yes | Yes |
| Hold seats, checkout, pay, view own bookings | No | Yes | Yes | Yes |
| Cancel own eligible booking | No | Yes | Yes | Yes |
| Create/update venues & seating layouts | No | No | Yes (own/assigned) | Yes |
| Create/update/publish/cancel events | No | No | Yes (own events) | Yes |
| View event-level bookings & analytics | No | No | Yes (own events) | Yes |
| Manage all users, events, bookings, platform analytics | No | No | No | Yes |

> **Security Rule**: Role checks are always enforced server-side in backend middleware and service-layer ownership checks—never trusted from frontend state alone.

---

## 2. Functional Requirements

### 2.1 Authentication & Users (`auth`, `users`)
- **FR-AUTH-01**: Users register with email and password (hashed using Argon2 or bcrypt; plaintext never stored or logged).
- **FR-AUTH-02**: Login returns a short-lived JWT access token and a rotating refresh token; only a cryptographic hash of the refresh token is persisted in `refresh_tokens`.
- **FR-AUTH-03**: Refresh token rotation invalidates used tokens and revokes token families on reuse detection.
- **FR-AUTH-04**: Logout revokes the active session/refresh token.
- **FR-AUTH-05**: Auth endpoints enforce strict rate limiting to mitigate credential stuffing and brute-force attacks.

### 2.2 Venues & Events (`venues`, `events`)
- **FR-VEN-01**: Organizers/Admins can create venues and define physical seating layouts (`venue_seats`: section, row, seat number, seat type).
- **FR-EVT-01**: Organizers can create draft events linked to a venue, with categories, descriptions, schedule (UTC), and images.
- **FR-EVT-02**: Publishing an event validates required business rules (valid future dates, venue assigned, pricing configured) and initializes independent `event_seats` inventory.
- **FR-EVT-03**: Public users can search, filter (category, date, city/venue, price), and paginate published events.
- **FR-EVT-04**: Organizers can only modify or view analytics for their own events; Admins can manage any event.

### 2.3 Seat Inventory (`inventory`)
- **FR-INV-01**: Each event maintains independent `event_seats` records; one physical `venue_seat` may be reused across multiple events.
- **FR-INV-02**: A unique constraint on `(event_id, venue_seat_id)` prevents duplicate seat inventory rows for the same event.
- **FR-INV-03**: Supported seat states: `AVAILABLE`, `HELD`, `BOOKED`, `BLOCKED`.
- **FR-INV-04**: Ticket prices are stored as integer minor currency units and always calculated/verified by the backend.

### 2.4 Bookings & Reservations (`bookings`)
- **FR-BKG-01**: Authenticated users can temporarily hold one or more `AVAILABLE` seats atomically (`AVAILABLE -> HELD`) with a server-enforced TTL (e.g., 10 minutes).
- **FR-BKG-02**: Concurrent hold attempts for the same seat must allow at most one winner; losing requests receive a deterministic conflict response (`409 Conflict`).
- **FR-BKG-03**: Reservation creation supports `Idempotency-Key` headers to safely handle network retries.
- **FR-BKG-04**: Expired holds automatically transition `HELD -> AVAILABLE` via background cleanup, guarded against releasing already `BOOKED` seats or stale expiration jobs.
- **FR-BKG-05**: Bookings are confirmed (`HELD -> BOOKED`) only after backend payment verification—never by client redirect alone.

### 2.5 Payments (`payments`)
- **FR-PAY-01**: Payment integration uses a provider-agnostic adapter interface (starting with a sandbox provider).
- **FR-PAY-02**: Payment states: `PENDING`, `PROCESSING`, `SUCCEEDED`, `FAILED`, `REFUNDED`.
- **FR-PAY-03**: Webhooks verify cryptographic signatures and persist `webhook_events` to guarantee idempotent processing across duplicate deliveries.
- **FR-PAY-04**: Late payment success arriving after reservation expiration triggers an explicit recovery policy (re-verify seat availability or initiate an auditable automatic refund).

### 2.6 Notifications, Analytics & Admin (`notifications`, `analytics`, `admin`)
- **FR-NOT-01**: Critical domain events (booking confirmed, payment failed, reservation expired) are written to `outbox_events` inside the same database transaction and published to RabbitMQ asynchronously.
- **FR-NOT-02**: Notification consumers are idempotent, use durable queues with manual acks, retry with backoff, and route poison messages to Dead-Letter Queues (DLQs).
- **FR-ANA-01**: Admin and Organizer dashboards provide revenue, booking volume, conversion, and event performance metrics without locking transactional booking paths.
- **FR-ADM-01**: Sensitive administrative actions are recorded in `audit_logs`.

---

## 3. Non-Functional Requirements

| Category | Requirement |
| :--- | :--- |
| **Correctness & Consistency** | Zero double-booked seats under concurrent load; ACID transactions with row-level locks (`SELECT ... FOR UPDATE`) in deterministic seat ID order. |
| **Financial Accuracy** | Zero floating-point arithmetic for money; store integer minor currency units + currency code. |
| **Scalability** | Stateless Express API instances horizontally scalable behind Nginx; shared state in PostgreSQL, Redis, and RabbitMQ. |
| **Performance** | Event discovery & cached detail endpoints served cleanly via Redis cache-aside with explicit invalidation; measured via k6 load tests (not assumed). |
| **Resilience** | Graceful degradation if Redis cache is cold/unavailable; circuit breakers, timeouts, and exponential backoff + jitter for external payment calls; graceful shutdown draining in-flight requests. |
| **Security** | OWASP API Top 10 protections: Zod input validation, parameterized Prisma queries, Helmet security headers, strict CORS, rate limiting, secret hygiene, no stack traces in production. |
| **Observability** | Request ID correlation, structured Pino JSON logs, `/health` and `/ready` probes, Prometheus metrics, Grafana dashboards, OpenAPI/Swagger docs. |
| **Maintainability** | Strict TypeScript, modular monolith boundaries, automated unit/integration/e2e/concurrency tests, and up-to-date ADRs & diagrams. |
