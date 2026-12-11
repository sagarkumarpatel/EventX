# EventX — Project Progress Tracker

**Last Updated**: 2026-12-11
**Current Phase**: Phase 12 — Deployment and Production Readiness (Completed — All Phases 0–12 Complete)
**Current Subtask**: Task 12.5 — Backup & Recovery, Security Review, Docs & Phase 12 Closure (Completed)

---

## Phase Status Overview

| Phase | Name | Status |
| :---: | :--- | :--- |
| **0** | Architecture and Project Planning | Completed |
| **1** | Project Foundation and Infrastructure | Completed |
| **2** | Authentication and Authorization | Completed |
| **3** | Event and Venue Management | Completed |
| **4** | Seat Inventory Management | Completed |
| **5** | Booking and Reservation Engine | Completed |
| **6** | Payment Integration | Completed |
| **7** | Asynchronous Messaging and Notifications | Completed |
| **8** | Caching and Performance Optimization | Completed |
| **9** | Scalability and Distributed Systems | Completed |
| **10** | Admin Dashboard and Analytics | Completed |
| **11** | Testing and Reliability | Completed |
| **12** | Deployment and Production Readiness | Completed |

---

## Completed Tasks

- **[Phase 0 — Task 0.1]**
  - Created `.gitignore` protecting environment secrets, certificates, build outputs, and local artifacts.
  - Created `docs/PROJECT_OVERVIEW.md` defining product scope, core concurrency challenges, personas, and architectural philosophy.
  - Created `docs/REQUIREMENTS.md` defining RBAC matrix, functional requirements per module, and non-functional requirements.
  - Initialized `docs/PROJECT_PROGRESS.md`.

---

- **[Phase 0 — Task 0.2]**
  - Created `docs/ARCHITECTURE.md` defining modular monolith boundaries, layering, concurrency/deadlock prevention, payment safety, and transactional outbox flow.
  - Created `docs/TECH_STACK.md` documenting frontend, backend, database/messaging, and testing/observability choices.
  - Created `docs/DEVELOPMENT_ROADMAP.md` detailing deliverables and exit gates for Phases 0–12.
  - Created `docs/diagrams/architecture-and-er.md` with Mermaid High-Level System Architecture and 13-entity Database ER diagrams.

- **[Phase 0 — Task 0.3]**
  - Created `docs/decisions/README.md` and ADRs `001` through `006` covering modular monolith, PostgreSQL ACID + double-booking prevention, Redis boundaries, RabbitMQ + transactional outbox, idempotency & late-payment recovery, and horizontal scaling & consistency trade-offs.

- **[Phase 1 — Task 1.1]**
  - Configured pnpm workspace (`pnpm-workspace.yaml`), root `package.json`, ESLint (`eslint.config.mjs`), and Prettier (`.prettierrc.json`, `.prettierignore`).
  - Created `@eventx/config` (`packages/config`) with strict base and Node TypeScript configs.
  - Created `@eventx/shared-types` (`packages/shared-types`) with domain enums, API response envelopes, readiness types, and a Vitest unit test.
  - Verified `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` all pass.
- **[Phase 1 — Task 1.2]**
  - Created `docker-compose.yml` defining `postgres:16-alpine`, `redis:7-alpine`, and `rabbitmq:3.13-management-alpine` with persistent named volumes, bridge network, and container health checks.
  - Created `.env.example` and verified local `.env` is ignored by `.gitignore`.
  - Created `infrastructure/docker/README.md`.
  - Validated `docker compose config --quiet` and `pnpm format:check`. (Live `docker compose up -d --wait` pending Docker Desktop startup.)

- **[Phase 1 — Task 1.3]**
  - Created `@eventx/api` (`apps/api`) with strict TypeScript, Pino structured logger (with secret redaction), request ID middleware, Zod env validation, centralized error handler (`AppError`, `ZodError`, `INVALID_JSON`), and `/health` + `/ready` endpoints.
  - Added graceful shutdown (`SIGINT`/`SIGTERM`) in `src/server.ts`.
  - Verified `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`9` tests passing across `3` test files including Supertest HTTP checks).

- **[Phase 1 — Task 1.4]**
  - Created `prisma/schema.prisma` with PostgreSQL datasource, `UserRole` enum, and baseline `User` (`users`) table (UUID PK, UTC `timestamptz`).
  - Implemented `apps/api/src/infrastructure/` probes & clients (`prisma.ts`, `redis.ts`, `rabbitmq.ts`, `readiness.ts`) and wired them into `server.ts` `/ready` + graceful shutdown.
  - Generated Prisma Client to `apps/api/src/generated/prisma` (copied to `dist/generated/` on build) and verified `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`12` tests passing across `4` files).
  - Live `prisma migrate dev` and live `/ready` container test deferred until Docker Desktop is started.

- **[Phase 1 — Task 1.5]**
  - Created `@eventx/web` (`apps/web`) with Next.js 15 App Router, React 19, strict TypeScript, Tailwind CSS v3, TanStack Query (`QueryProvider`), Zod public env validation, centralized typed API client (`apiFetch`, `ApiClientError`), and `ApiStatusCard` live connectivity view.
  - Added Vitest unit tests (`src/lib/api-client.test.ts`) with `@` alias resolution (`vitest.config.ts`).
  - Verified `next build` (`✓ Compiled successfully`, 4/4 static pages), `pnpm -r typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm list -r --depth 0`, and `pnpm test` (`14` tests passing across `5` test files).

- **[Phase 1 — Task 1.6]**
  - Created root `README.md` and directory scaffolds (`infrastructure/nginx/README.md`, `infrastructure/monitoring/README.md`, `docs/api/README.md`, `docs/architecture/README.md`, `tests/integration/README.md`, `tests/load/README.md`).
  - Added convenience scripts in `package.json` (`dev:api`, `dev:web`, `infra:up`, `infra:down`, `infra:ps`).
  - Configured Docker PostgreSQL host port `5433` (avoiding collision with local `postgresql-x64-18` on `5432`) in `docker-compose.yml`, `.env.example`, `.env`, and `infrastructure/docker/README.md`.
  - Verified all 3 Docker containers (`eventx-postgres`, `eventx-redis`, `eventx-rabbitmq`) running and `healthy`.
  - Applied initial Prisma migration `20261210062412_init` (`prisma/migrations/20261210062412_init/migration.sql`).
  - Verified live HTTP smoke checks: `GET /health` -> `200`, `GET /ready` -> `200 OK` (`postgres: up`, `redis: up`, `rabbitmq: up`), and `GET http://localhost:3000/` -> `200`.

- **[Phase 2 — Task 2.1]**
  - Added `RefreshToken` (`refresh_tokens`) model and relation on `User` in `prisma/schema.prisma` (`token_hash` unique 64-char SHA-256 hex, `family_id`, `replaced_by_id`, `revoked_at`, `expires_at`, indexes on `user_id`, `family_id`, `expires_at`).
  - Applied migration `20261210063656_add_refresh_tokens` against Docker PostgreSQL (`5433`) and regenerated Prisma Client.
  - Extended `apps/api/src/config/env.ts`, `.env.example`, and local `.env` with `JWT_ACCESS_SECRET` (min 32 chars), `JWT_ACCESS_TTL`, `REFRESH_TOKEN_TTL_DAYS`, and `BCRYPT_ROUNDS`.
  - Added shared auth DTOs in `packages/shared-types/src/auth.ts`.
  - Verified `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`14/14` passing across `5` files).

- **[Phase 2 — Task 2.2]**
  - Implemented `apps/api/src/shared/crypto.ts` (`bcryptjs` password hashing/verification, random opaque token generation, SHA-256 token hashing) and `apps/api/src/shared/jwt.ts` (`HS256` JWT access token sign/verify with Zod claim validation).
  - Added Express `Request.user` augmentation (`apps/api/src/types/express.d.ts`), `authenticate` Bearer middleware (`src/middleware/authenticate.ts`), `requireRole` RBAC middleware (`src/middleware/authorize.ts`), `cookie-parser` in `app.ts`, and fail-open Redis rate limiter (`src/middleware/rate-limit.ts`).
  - Verified `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`25` tests passing across `9` test files).

- **[Phase 2 — Task 2.3]**
  - Implemented `auth` module (`apps/api/src/modules/auth/`): `register`, `login`, `refresh` (row-locked `FOR UPDATE` atomic rotation + token-family reuse revocation), and `logout` with `HttpOnly` `SameSite=Lax` cookie scoped to `/api/v1/auth`.
  - Implemented `users` module (`apps/api/src/modules/users/`): `GET /api/v1/users/me`, `PATCH /api/v1/users/me` (profile & password update), and `GET /api/v1/users` (`ADMIN`-only paginated list).
  - Wired both modules + Redis auth rate limiter into `app.ts` and `server.ts`.
  - Verified `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`33` tests passing across `11` test files, including live PostgreSQL integration tests).

- **[Phase 2 — Task 2.4]**
  - Extended `apps/web/src/lib/api-client.ts` with in-memory JWT access token handling and single-flight deduplicated `/auth/refresh` retry on `401`.
  - Created `apps/web/src/lib/auth-api.ts` and `AuthProvider` (`src/providers/auth-provider.tsx`) for session restoration, login/register, and cache-clearing logout.
  - Built `Navbar` (`src/components/navbar.tsx`), `/login`, `/register`, and protected `/profile` pages using React Hook Form + Zod.
  - Added silent-refresh & token-clearing tests in `apps/web/src/lib/api-client.test.ts` and verified `next build` (7 static pages), `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`35` tests passing across `11` files).

- **[Phase 2 — Task 2.5]**
  - Created `docs/diagrams/auth-flow.md` (Mermaid sequence diagrams for registration/login, single-flight refresh rotation, token-family reuse revocation, and logout).
  - Created `docs/api/auth.md` documenting all `/api/v1/auth/*` and `/api/v1/users/*` endpoints, DTOs, cookie attributes, rate limits, and status codes.
  - Verified full workspace `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` (`35/35` passing across `11` files), and live end-to-end HTTP smoke flow against Docker Postgres/Redis/RabbitMQ (`register` `201` -> `/users/me` `200` -> `/auth/refresh` `200` -> `/auth/logout` `200`, plus `/login`, `/register`, `/profile` `200`).

- **[Phase 3 — Task 3.1]**
  - Added `EventStatus` enum (`DRAFT`, `PUBLISHED`, `CANCELLED`), `Venue` (`venues`), `VenueSeat` (`venue_seats` with unique `(venue_id, section, row_label, seat_number)`), and `Event` (`events` with unique `slug` and search/status indexes) to `prisma/schema.prisma`.
  - Applied migration `20261210070057_add_venues_and_events` against Docker PostgreSQL (`5433`) and regenerated Prisma Client.
  - Added shared venue & event DTOs in `packages/shared-types/src/venue.ts` and `packages/shared-types/src/event.ts`.
  - Verified `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`35/35` passing across `11` files).

- **[Phase 3 — Task 3.2]**
  - Implemented `venues` module (`apps/api/src/modules/venues/`): `GET /api/v1/venues`, `GET /api/v1/venues/mine`, `GET /api/v1/venues/:id`, `POST /api/v1/venues`, `PATCH /api/v1/venues/:id`, and `POST /api/v1/venues/:id/seats`.
  - Enforced `ORGANIZER`/`ADMIN` RBAC, venue ownership checks, `totalCapacity` guards (locking `venues` row `FOR UPDATE` during seat additions), and duplicate seat conflict handling (`409`).
  - Wired into `app.ts` and verified `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`38/38` passing across `12` files).

- **[Phase 3 — Task 3.3]**
  - Implemented `events` module (`apps/api/src/modules/events/`): `GET /api/v1/events`, `GET /api/v1/events/mine`, `GET /api/v1/events/manage/:id`, `GET /api/v1/events/:idOrSlug`, `POST /api/v1/events`, `PATCH /api/v1/events/:id`, `POST /api/v1/events/:id/publish`, and `POST /api/v1/events/:id/cancel`.
  - Enforced `ORGANIZER`/`ADMIN` RBAC, event ownership checks, publish business rules (future `startsAt`, `endsAt > startsAt`, venue has at least 1 configured seat), unique slug generation, and search/category/city/date filtering + pagination.
  - Wired into `app.ts` and verified `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`41/41` passing across `13` files).

- **[Phase 3 — Task 3.4]**
  - Created typed API clients (`apps/web/src/lib/events-api.ts`, `apps/web/src/lib/venues-api.ts`) and unit tests (`src/lib/events-api.test.ts`).
  - Built `<EventCard />` (`src/components/event-card.tsx`), public `/events` search/filter/pagination page, public `/events/[slug]` event detail page, and role-gated `/organizer` dashboard (venue creation, batch seating layout addition, draft event creation, publish/cancel actions).
  - Updated `Navbar` (`Events` + role-aware `Organizer` link) and home page (`Browse Events` CTA).
  - Verified `next build` (9 routes), `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`43/43` passing across `14` files).

- **[Phase 3 — Task 3.5]**
  - Created `docs/api/venues-events.md` documenting all `/api/v1/venues/*` and `/api/v1/events/*` endpoints, RBAC rules, lifecycle transitions, search/filter params, and status codes.
  - Verified `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` (`43/43` passing across `14` files), and live end-to-end Phase 3 smoke flow (`/events` & `/organizer` `200` -> create venue `201` -> add seats `201` -> create event `201` -> publish `200` -> public search `200` & `/events/[slug]` `200` -> cleanup).

- **[Phase 4 — Task 4.1]**
  - Added `SeatStatus` enum (`AVAILABLE`, `HELD`, `BOOKED`, `BLOCKED`), `EventPricingTier` (`event_pricing_tiers` with unique `(event_id, seat_category)`), and `EventSeat` (`event_seats` with unique `(event_id, venue_seat_id)`) to `prisma/schema.prisma`.
  - Applied migration `20261210083156_add_event_seat_inventory` against Docker PostgreSQL (`5433`) and regenerated Prisma Client.
  - Added shared inventory & pricing DTOs in `packages/shared-types/src/inventory.ts`.
  - Verified `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`43/43` passing across `14` files).

- **[Phase 4 — Task 4.2]**
  - Implemented `inventory` module (`apps/api/src/modules/inventory/`): `PUT/GET /api/v1/events/:eventId/pricing`, `GET /api/v1/events/:eventId/seats`, and `PATCH /api/v1/events/:eventId/seats/status` (`AVAILABLE <-> BLOCKED`).
  - Added `createOptionalAuthenticateMiddleware` in `authenticate.ts` so draft inventory/pricing remains private to the owning organizer/admin while published availability is public.
  - Integrated atomic `InventoryService.initializeForEventTx` inside `EventService.publishEvent`'s `FOR UPDATE` PostgreSQL transaction.
  - Added `apps/api/vitest.config.ts` (`fileParallelism: false`) and verified `pnpm build` (API + shared-types), `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`45/45` passing across `15` files).

- **[Phase 4 — Task 4.3]**
  - Expanded `apps/api/src/modules/inventory/inventory.test.ts` (`4` PostgreSQL integration tests total):
    - Verified `HELD` and `BOOKED` seat immutability guards (`PATCH /api/v1/events/:eventId/seats/status` rejects manual block/unblock with `409 Conflict`).
    - Verified multi-event physical seat reuse & isolation (two events sharing the same venue initialize independent `event_seats` rows with independent pricing and blocking state) and confirmed `UNIQUE (event_id, venue_seat_id)` raises Prisma `P2002`.
    - Verified concurrent double-publish race safety (`Promise.all` yields `[200, 400]` and initializes exact seat count with zero duplicate rows).
  - Verified `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`47/47` passing across `15` test files).

- **[Phase 4 — Task 4.4]**
  - Added `apps/web/src/lib/inventory-api.ts` + unit tests in `apps/web/src/lib/inventory-api.test.ts` (`5` tests for natural section/row/seat sorting, minor-unit formatting, integer subtotal calculation, query builder, and tier validation).
  - Updated `publishEvent` in `apps/web/src/lib/events-api.ts` to optionally submit pricing tiers or default pricing.
  - Built reusable `<SeatAvailabilityGrid />` (`apps/web/src/components/seat-availability-grid.tsx`) supporting public seat browsing/preview (`customer` mode) and batch `AVAILABLE <-> BLOCKED` management (`organizer` mode) with section/status filters and summary metrics.
  - Built `<OrganizerInventoryPanel />` (`apps/web/src/components/organizer-inventory-panel.tsx`), replaced the placeholder on `apps/web/src/app/events/[slug]/page.tsx`, and integrated pricing tier & seat controls into `apps/web/src/app/organizer/page.tsx`.
  - Verified `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm --filter @eventx/web build` (`9/9` routes built), and `pnpm test` (`52/52` passing across `16` test files).

- **[Phase 4 — Task 4.5]**
  - Documented Seat Inventory & Pricing API endpoints, RBAC visibility rules, state machine, and concurrency guarantees in `docs/api/inventory.md` and updated `docs/api/README.md`.
  - Verified live Docker containers (`eventx-postgres`, `eventx-redis`, `eventx-rabbitmq` healthy), Prisma schema (`4` migrations up to date on PostgreSQL `5433`), `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, full monorepo `pnpm build` (`shared-types`, `api`, `web`), and `pnpm test` (`52/52` passing across `16` files).

- **[Phase 5 — Task 5.1]**
  - Added `BookingStatus`, `Booking` (`bookings`), `BookingItem` (`booking_items`), and `IdempotencyKey` (`idempotency_keys`) models plus `EventSeat.heldByBooking` relation to `prisma/schema.prisma`.
  - Applied migration `20261210100038_add_bookings_and_idempotency` on Docker PostgreSQL (`5433`) and regenerated Prisma Client.
  - Added `RESERVATION_HOLD_TTL_SECONDS` and `HOLD_EXPIRY_SWEEP_INTERVAL_MS` to `apps/api/src/config/env.ts`, `.env.example`, and test configs.
  - Added shared booking DTOs in `packages/shared-types/src/booking.ts` and exported from `packages/shared-types`.
  - Verified `@eventx/shared-types` build, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`52/52` passing across `16` test files).

- **[Phase 5 — Task 5.2]**
  - Implemented `apps/api/src/modules/bookings/` (`booking.types.ts`, `booking.schema.ts`, `booking.repository.ts`, `booking.service.ts`, `booking.controller.ts`, `booking.routes.ts`) and mounted `/api/v1/bookings` in `apps/api/src/app.ts`.
  - Implemented atomic multi-seat reservations (`POST /api/v1/bookings`) using PostgreSQL advisory lock per idempotency tuple, deterministic `ORDER BY id ASC FOR UPDATE` row locking, backend-only minor-unit total calculation, `Idempotency-Key` response replay & mismatch rejection (`409`), and fail-open Redis hold coordination (`hold:booking:<id>`).
  - Implemented `GET /api/v1/bookings`, `GET /api/v1/bookings/:id` (owner/admin authorization), and `POST /api/v1/bookings/:id/cancel` releasing `HELD -> AVAILABLE`.
  - Configured `singleFork: true` in `apps/api/vitest.config.ts` and added PostgreSQL integration tests in `booking.test.ts` (`55/55` workspace tests passing across `17` files).

- **[Phase 5 — Task 5.3]**
  - Added `expireStaleBookingsBatch` in `booking.repository.ts` using PostgreSQL `FOR UPDATE SKIP LOCKED` + deterministic seat locking (`ORDER BY id ASC FOR UPDATE`) to release expired `PENDING_PAYMENT` holds (`HELD -> AVAILABLE`) without touching `CONFIRMED`/`BOOKED` records.
  - Created `apps/api/src/modules/bookings/booking-expiry.worker.ts` (`BookingExpiryWorker`) and wired `start()` / `await stop()` cleanly into `apps/api/src/server.ts` graceful shutdown.
  - Expanded `booking.test.ts` (`7` integration tests total) proving 10-user single-seat race (`1` `201` + `9` `409`), deadlock-free overlapping opposite-order multi-seat reservations, 5-way parallel identical `Idempotency-Key` serialization, and stale-job-safe hold expiration (`59/59` workspace tests passing across `17` files).

- **[Phase 5 — Task 5.4]**
  - Created `apps/web/src/lib/bookings-api.ts` + `apps/web/src/lib/bookings-api.test.ts` (`3` unit tests for countdown math/formatting, query builders, and `Idempotency-Key` generation).
  - Updated `<SeatAvailabilityGrid />` (`mode="customer"`) with **"Reserve selected seats"** CTA, `10`-seat limit enforcement, per-attempt `Idempotency-Key` persistence across retries, `409` stale-seat auto-refresh, and redirect to `/bookings/[id]`.
  - Built `/bookings` (`apps/web/src/app/bookings/page.tsx`) customer booking history with status filter, pagination, and quick cancel, and `/bookings/[id]` (`apps/web/src/app/bookings/[id]/page.tsx`) with live 1-second hold countdown, authoritative seat totals, and reservation cancellation.
  - Added **My Bookings** link in `apps/web/src/components/navbar.tsx`.
  - Verified `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm --filter @eventx/web build` (`10/10` routes built), and `pnpm test` (`62/62` passing across `18` files).

- **[Phase 5 — Task 5.5]**
  - Documented Bookings & Reservations API endpoints, locking/idempotency rules, and expiration behavior in `docs/api/bookings.md` and updated `docs/api/README.md`.
  - Created Booking + Stale-Safe Reservation Expiry Mermaid sequence diagrams in `docs/diagrams/booking-flow.md`.
  - Verified live Docker containers (`eventx-postgres`, `eventx-redis`, `eventx-rabbitmq` healthy), Prisma schema (`5` migrations up to date on PostgreSQL `5433`), `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, full monorepo `pnpm build` (`shared-types`, `api`, `web` `10/10` routes), and `pnpm test` (`62/62` passing across `18` files).

- **[Phase 6 — Task 6.1]**
  - Added `PaymentStatus`, `WebhookEventStatus`, `Payment` (`payments`), `WebhookEvent` (`webhook_events` with `UNIQUE (provider, provider_event_id)`), and `AuditLog` (`audit_logs`) models in `prisma/schema.prisma`.
  - Applied migration `20261211033804_add_payments_webhooks_audit_logs` on Docker PostgreSQL (`5433`) and regenerated Prisma Client.
  - Added `PAYMENT_PROVIDER`, `PAYMENT_WEBHOOK_SECRET`, and `PAYMENT_WEBHOOK_TOLERANCE_SECONDS` to `apps/api/src/config/env.ts`, `.env.example`, and test fixtures.
  - Added shared payment DTOs in `packages/shared-types/src/payment.ts` and exported from `packages/shared-types`.
  - Verified `@eventx/shared-types` build, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`62/62` passing across `18` files).

- **[Phase 6 — Task 6.2]**
  - Created `apps/api/src/modules/payments/` (`payment-provider.interface.ts`, `sandbox-payment.provider.ts`, `payment.types.ts`, `payment.schema.ts`, `payment.repository.ts`, `payment.service.ts`, `payment.controller.ts`, `payment.routes.ts`) and mounted `/api/v1/payments` in `apps/api/src/app.ts`.
  - Implemented `SandboxPaymentProvider` with HMAC-SHA256 (`t=...,v1=...`) signature generation/verification (`timingSafeEqual` + timestamp replay window), server-derived `booking.totalMinor` pricing, two-phase order initiation (never holding DB locks across gateway calls), `Idempotency-Key` replay/conflict enforcement, duplicate active payment prevention, gateway failure recovery, and `GET /api/v1/payments/:id/verify` synchronization.
  - Added PostgreSQL integration tests in `payment.test.ts` (`65/65` workspace tests passing across `19` files).

- **[Phase 6 — Task 6.3]**
  - Wired raw-body buffer capture (`req.rawBody`) inside `express.json({ verify })` in `apps/api/src/app.ts` and `apps/api/src/types/express.d.ts`, and mounted `POST /api/v1/webhooks/payments` + `POST /api/v1/payments/:id/refund`.
  - Implemented `processWebhookEventAtomic` verifying raw-body HMAC signatures, deduplicating `(provider, provider_event_id)` in `webhook_events`, atomically confirming `PENDING_PAYMENT -> CONFIRMED` (`HELD -> BOOKED`), and enforcing the explicit late-payment recovery policy (`LATE_PAYMENT_RECOVERED` if original seats remain `AVAILABLE`, or `LATE_PAYMENT_AUTO_REFUNDED` + `AuditLog` if seats were reassigned).
  - Implemented auditable manual refunds (`POST /api/v1/payments/:id/refund`) releasing `BOOKED -> AVAILABLE` seats cleanly with double-refund rejection (`409`).
  - Expanded `payment.test.ts` (`7` PostgreSQL tests total; `69/69` workspace tests passing across `19` files).

- **[Phase 6 — Task 6.4]**
  - Added server-signed non-production sandbox completion endpoint (`POST /api/v1/payments/:id/sandbox-complete`) so browser checkout triggers real HMAC-SHA256 webhooks without exposing `PAYMENT_WEBHOOK_SECRET` to the client.
  - Created `apps/web/src/lib/payments-api.ts` + `apps/web/src/lib/payments-api.test.ts` (`3` unit tests for query builder, attempt ordering, status badges, and refund schema).
  - Updated `/bookings/[id]` (`apps/web/src/app/bookings/[id]/page.tsx`) with live payment order initiation (`Idempotency-Key`), Sandbox authorization/decline controls, server-side `/verify` sync, retry flow, and auditable self-refunds on `CONFIRMED` bookings.
  - Created `/payments` (`apps/web/src/app/payments/page.tsx`) payment history page with status filter & pagination, plus **Payments** link in `apps/web/src/components/navbar.tsx`.
  - Verified `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm --filter @eventx/web build` (`11/11` routes built), and `pnpm test` (`73/73` passing across `20` files).

- **[Phase 6 — Task 6.5]**
  - Documented Payments, Webhooks, Idempotency & Late-Recovery rules in `docs/api/payments.md` and updated `docs/api/README.md`.
  - Created Payment Settlement + Late-Payment Recovery/Auto-Refund Mermaid sequence diagrams in `docs/diagrams/payment-flow.md`.
  - Verified live Docker containers (`eventx-postgres`, `eventx-redis`, `eventx-rabbitmq` healthy), Prisma schema (`6` migrations up to date on PostgreSQL `5433`), `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, full monorepo `pnpm build` (`shared-types`, `api`, `web` `11/11` routes), and `pnpm test` (`73/73` passing across `20` files).

- **[Phase 7 — Task 7.1]**
  - Added `OutboxStatus`, `NotificationStatus`, `NotificationChannel`, `OutboxEvent` (`outbox_events`), and `Notification` (`notifications` with `UNIQUE (outbox_event_id)`) models in `prisma/schema.prisma`.
  - Applied migration `20261211040042_add_outbox_and_notifications` on Docker PostgreSQL (`5433`) and regenerated Prisma Client.
  - Added `OUTBOX_POLL_INTERVAL_MS`, `NOTIFICATION_MAX_RETRIES`, and `NOTIFICATION_RETRY_DELAY_MS` to `apps/api/src/config/env.ts`, `.env.example`, and test fixtures.
  - Added shared notification & outbox DTOs (`packages/shared-types/src/notification.ts`, `enums.ts`) and exported from `@eventx/shared-types`.
  - Verified `@eventx/shared-types` build, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`73/73` passing across `20` files).

- **[Phase 7 — Task 7.2]**
  - Implemented transactional `outbox_events` emission inside `BookingRepository.expireStaleBookingsBatch` (`booking.expired`) and `PaymentRepository` (`payment.failed`, `payment.succeeded`, `booking.confirmed` with `lateRecovered`, `payment.refunded`) in the same ACID transactions as booking/payment state mutations.
  - Built durable RabbitMQ topology (`eventx.events`, `eventx.dlx`, `notifications.queue`, `notifications.retry.queue` with DLX re-routing to `notifications.retry`, `notifications.dlq`) and publisher-confirm delivery in `apps/api/src/infrastructure/rabbitmq.ts`.
  - Implemented `OutboxRepository` (`FOR UPDATE SKIP LOCKED` + 30s claim visibility lease, `markPublished`, `markRetryOrFailed` exponential backoff) and `OutboxRelayWorker` wired into `apps/api/src/server.ts`.
  - Added `apps/api/src/modules/notifications/outbox.test.ts` (live PostgreSQL + RabbitMQ topology/relay + offline backoff tests) and verified `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`75/75` passing across `21` files).

- **[Phase 7 — Task 7.3]**
  - Implemented `EmailSender` interface & structured `LogEmailSender`, notification Zod schemas, template renderer for all 5 domain events (`booking.confirmed`, `booking.expired`, `payment.succeeded`, `payment.failed`, `payment.refunded`), and `NonRetryableNotificationError`.
  - Implemented `NotificationRepository` with PostgreSQL `INSERT ... ON CONFLICT (outbox_event_id) DO NOTHING` + `FOR UPDATE` row locking to guarantee at-most-once email delivery without aborted transaction states, plus `NotificationService` (`listNotifications`, `processDomainEvent`, `recordFailure`).
  - Added dedicated AMQP consumer subscription support (`subscribeNotifications` with cancel-before-drain shutdown) in `apps/api/src/infrastructure/rabbitmq.ts`, `NotificationConsumerWorker` (manual ack, retry queue re-enqueue via `sendToRetryQueue`, and DLQ dead-lettering via `nack`), and authenticated `GET /api/v1/notifications` endpoint wired in `apps/api/src/app.ts` and `apps/api/src/server.ts`.
  - Added `apps/api/src/modules/notifications/notification.test.ts` and expanded `apps/api/src/modules/notifications/outbox.test.ts` with live RabbitMQ E2E delivery, deduplication, retry recovery, and DLQ tests (`pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` `79/79` passing across `22` files).

- **[Phase 7 — Task 7.4]**
  - Created `apps/web/src/lib/notifications-api.ts` (`buildNotificationsQueryString`, `getNotificationStatusBadgeClass`, `formatNotificationEventType`, `fetchMyNotifications`) and unit tests in `apps/web/src/lib/notifications-api.test.ts`.
  - Built `/notifications` (`apps/web/src/app/notifications/page.tsx`) inbox page with status filter (`All statuses`, `SENT`, `PENDING`, `FAILED`), manual refresh, expandable email body inspection, and pagination, plus **Notifications** link in `apps/web/src/components/navbar.tsx`.
  - Verified `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm --filter @eventx/web build` (`12/12` routes built including `/notifications`), and `pnpm test` (`81/81` passing across `23` files).

- **[Phase 7 — Task 7.5]**
  - Created `docs/api/notifications.md` (covering transactional outbox domain events, durable RabbitMQ exchange/queue/DLQ topology, `GET /api/v1/notifications`, environment configuration, and Dead-Letter Queue operational triage/replay runbook) and updated `docs/api/README.md`.
  - Created `docs/diagrams/messaging-flow.md` with Mermaid diagrams for the Transactional Outbox Relay + Idempotent Consumer flow and RabbitMQ Retry/DLQ topology.
  - Verified live Docker containers (`eventx-postgres`, `eventx-redis`, `eventx-rabbitmq` healthy), Prisma migrations (`7` migrations up to date on PostgreSQL `5433`), `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, full monorepo `pnpm build` (`shared-types`, `api`, `web` `12/12` routes), and `pnpm test` (`81/81` passing across `23` test files).

- **[Phase 8 — Task 8.1]**
  - Added `EVENT_CACHE_TTL_SECONDS`, `EVENT_LIST_CACHE_TTL_SECONDS`, and `POPULAR_EVENTS_CACHE_TTL_SECONDS` to `apps/api/src/config/env.ts`, `.env.example`, and test fixtures (`apps/api/src/config/env.test.ts` + 8 integration test files).
  - Added `CacheLookupStatus` (`HIT | MISS | BYPASS`) and `CacheStatsDto` to `packages/shared-types/src/api.ts` and rebuilt `@eventx/shared-types`.
  - Implemented `RedisCacheService` (`getJson`, `setJson`, `del`, `getNamespaceVersion`, `bumpNamespaceVersion`, `getStats`, `resetStats`) with fail-open degradation when Redis is absent/disconnected and structured hit/miss telemetry in `apps/api/src/infrastructure/cache.ts`, plus unit tests in `apps/api/src/infrastructure/cache.test.ts` (`83/83` passing across `24` test files).

- **[Phase 8 — Task 8.2]**
  - Added `PopularEventDto` and `ListPopularEventsQueryDto` to `packages/shared-types/src/event.ts` and rebuilt `@eventx/shared-types`.
  - Implemented `EventRepository.listPopularPublished` ranking upcoming published events by `CONFIRMED`/`PENDING_PAYMENT` booking count.
  - Created `EventCacheCoordinator` (`apps/api/src/modules/events/event-cache.ts`) and wired look-aside Redis caching into `EventService` (`GET /api/v1/events`, `GET /api/v1/events/popular`, `GET /api/v1/events/:idOrSlug`) with `X-Cache: HIT | MISS | BYPASS` headers and `GET /api/v1/health/cache` telemetry.
  - Wired immediate cache invalidation across `EventService` (`updateEvent`, `publishEvent`, `cancelEvent`) and `VenueService.updateVenue` (`findEventKeysForVenue`).
  - Added live Redis + PostgreSQL integration tests in `apps/api/src/modules/events/event-cache.test.ts` (`pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` `85/85` passing across `25` test files).

- **[Phase 8 — Task 8.3]**
  - Enabled PostgreSQL `pg_trgm` extension (`extensions = [pg_trgm]`) and added 10 targeted GIN trigram and composite indexes across `events`, `venues`, `bookings`, `payments`, and `notifications` in `prisma/schema.prisma`, applied via migration `20261211043315_phase8_performance_indexes` and verified live via `pg_indexes` and `EXPLAIN ANALYZE` (`Bitmap Index Scan on events_title_trgm_idx`).
  - Optimized `EventRepository.listPublicPublished` and `EventRepository.listByOrganizer` via `resolvePaginatedTotal` to eliminate redundant `COUNT(*)` queries whenever fewer than `limit` rows return.
  - Added integration assertion in `apps/api/src/modules/events/event-cache.test.ts` verifying cached `X-Cache: HIT` event reads never weaken authoritative PostgreSQL seat locking (`409` on second user reservation) and verified `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test` (`85/85` passing across `25` files).

- **[Phase 8 — Task 8.4]**
  - Added `buildPopularEventsQueryString` and `fetchPopularEvents` to `apps/web/src/lib/events-api.ts` and updated unit tests in `apps/web/src/lib/events-api.test.ts`.
  - Extended `EventCard` (`apps/web/src/components/event-card.tsx`) with an optional `bookingCount` badge and surfaced a **Popular Events** showcase section on `/events` (`apps/web/src/app/events/page.tsx`) during default browsing.
  - Verified `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm --filter @eventx/web build` (`12/12` routes), and `pnpm test` (`85/85` passing across `25` files).

- **[Phase 8 — Task 8.5]**
  - Executed reproducible local Redis (`HIT`) vs PostgreSQL (`BYPASS`) endpoint latency benchmarks across `100` requests/endpoint and recorded real measured `avg`/`p50`/`p95`/`p99` timings and `EXPLAIN ANALYZE` plans in `docs/performance/phase-8-benchmarks.md`.
  - Updated `docs/api/venues-events.md` with `GET /api/v1/events/popular`, `X-Cache` response headers, invalidation rules, and `GET /api/v1/health/cache`.
  - Verified live Docker containers (`eventx-postgres`, `eventx-redis`, `eventx-rabbitmq` healthy), Prisma schema (`8` migrations up to date on PostgreSQL `5433`), `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, full monorepo `pnpm build` (`shared-types`, `api`, `web` `12/12` routes), and `pnpm test` (`85/85` passing across `25` test files).

- **[Phase 9 — Task 9.1]**
  - Added Phase 9 scaling & resilience environment config (`INSTANCE_ID`, `TRUST_PROXY`, `DB_CONNECTION_LIMIT`, `DB_POOL_TIMEOUT_SECONDS`, `EXTERNAL_CALL_TIMEOUT_MS`, `CIRCUIT_BREAKER_FAILURE_THRESHOLD`, `CIRCUIT_BREAKER_RESET_MS`) in `apps/api/src/config/env.ts`, `.env.example`, and test fixtures.
  - Added `buildPooledDatabaseUrl` in `apps/api/src/infrastructure/prisma.ts` to enforce explicit `connection_limit` and `pool_timeout` bounds per API replica (`apps/api/src/server.ts`), plus unit tests in `apps/api/src/infrastructure/prisma.test.ts`.
  - Configured Express `trust proxy` hops (`TRUST_PROXY`), `X-Instance-Id` response headers, `instanceId` on `/health`, and shared Redis-backed `rl:write:` rate limiting across `/api/v1/bookings` and `/api/v1/payments` (keeping `/api/v1/webhooks` exempt).
  - Verified multi-instance Redis rate limiting across independent Express instances (`api-instance-a`, `api-instance-b`) using `X-Forwarded-For` client IPs (`apps/api/src/middleware/rate-limit.test.ts`, `88/88` tests passing across `26` files).

- **[Phase 9 — Task 9.2]**
  - Implemented `withTimeout`, exponential backoff with full jitter (`withRetry`), `isTransientError` (retrying only 5xx/network faults, never 4xx), and `CircuitBreaker` (`CLOSED -> OPEN -> HALF_OPEN -> CLOSED`) in `apps/api/src/shared/resilience.ts`.
  - Wrapped `PaymentProviderAdapter` with `ResilientPaymentProvider` (`apps/api/src/modules/payments/resilient-payment.provider.ts`), updated `PaymentService.simulateSandboxCompletion` capability detection, and wired `GET /api/v1/health/resilience` telemetry in `apps/api/src/app.ts` and `health.routes.ts`.
  - Added unit tests (`apps/api/src/shared/resilience.test.ts`) and live PostgreSQL + gateway outage integration tests (`apps/api/src/modules/payments/resilient-payment.test.ts`, verifying `92/92` passing across `28` test files).

- **[Phase 9 — Task 9.3]**
  - Created `.dockerignore` and multi-stage Alpine production Dockerfile `infrastructure/docker/api.Dockerfile` (`node:22-alpine`, `openssl`, cached pnpm install, Linux Prisma generate, `pnpm deploy --prod`, non-root `node` user, container healthcheck).
  - Configured Nginx upstream load balancing (`infrastructure/nginx/nginx.conf`) across `api-1` and `api-2` with `keepalive`, `X-Forwarded-For` / `X-Forwarded-Proto` proxy headers, bounded timeouts, and `/nginx-health`.
  - Created `docker-compose.scale.yml` (`eventx-api-1`, `eventx-api-2`, `eventx-nginx` on port `8080`) and verified live Docker container health (`6/6` healthy), round-robin `X-Instance-Id` alternation (`api-1` / `api-2`), `/ready` across `postgres`/`redis`/`rabbitmq`, and cross-instance Redis caching (`api-2` `MISS` -> `api-1` `HIT`).

- **[Phase 9 — Task 9.4]**
  - Extended `ReadinessStatusResponse` (`packages/shared-types/src/api.ts`) and `HealthService.getReadiness` (`apps/api/src/modules/health/health.service.ts`) with a `draining` state (`503` on `/ready`) triggered immediately on `SIGINT`/`SIGTERM`, plus `server.closeIdleConnections?.()` keepalive socket drainage in `apps/api/src/server.ts`.
  - Added readiness draining unit test in `apps/api/src/infrastructure/readiness.test.ts` and multi-instance coordination tests in `apps/api/src/modules/health/scaling-coordination.test.ts` verifying draining `503`, concurrent two-instance reservation lock protection (zero double-booking), and parallel `BookingExpiryWorker` / `OutboxRelayWorker` `FOR UPDATE SKIP LOCKED` exclusivity (`96/96` passing across `29` files).

- **[Phase 9 — Task 9.5]**
  - Created `docs/architecture/scalability.md` (and linked from `docs/architecture/README.md`) documenting Nginx multi-instance routing, PostgreSQL pool budgeting (`DB_CONNECTION_LIMIT`), `FOR UPDATE SKIP LOCKED` coordination, `CircuitBreaker` / jittered retry isolation, graceful draining, and explicit read-replica lag trade-offs.
  - Created `docs/diagrams/scaling-flow.md` with Mermaid architecture, circuit breaker state machine, and graceful draining sequence diagrams.
  - Added `docs/decisions/007-read-replicas-and-circuit-breaker.md` and updated `docs/decisions/README.md`.
  - Verified full workspace `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, full monorepo `pnpm build` (`shared-types`, `api`, `web` `12/12` routes), live Docker infrastructure health, Prisma migrations (`8` migrations up to date), and `pnpm test` (`96/96` passing across `29` test files).

- **[Phase 10 — Task 10.1]**
  - Added shared analytics and admin DTOs in `packages/shared-types/src/analytics.ts` and `packages/shared-types/src/admin.ts`, exported via `packages/shared-types/src/index.ts`.
  - Added analytics & admin query indexes to `prisma/schema.prisma` (`users`, `bookings`, `payments`, `audit_logs`) and applied Prisma migration `20261211091046_add_analytics_indexes`.
  - Added `ANALYTICS_CACHE_TTL_SECONDS` (`env.ts`, `.env.example`, `env.test.ts`) and created `AnalyticsCacheCoordinator` (`apps/api/src/modules/analytics/analytics-cache.ts`) with unit tests (`analytics-cache.test.ts`).

- **[Phase 10 — Task 10.2]**
  - Implemented `apps/api/src/modules/analytics/` (`analytics.types.ts`, `analytics.schema.ts`, `analytics.repository.ts`, `analytics.service.ts`, `analytics.controller.ts`, `analytics.routes.ts`) and wired `/api/v1/analytics` in `apps/api/src/app.ts` with `ADMIN`-only RBAC.
  - Added index-backed PostgreSQL aggregation endpoints (`GET /overview`, `GET /trends`, `GET /events`) supporting `from`/`to` UTC date range and `eventId` filtering, integer minor-unit revenue math (`gross`, `refunded`, `net`), seat occupancy rates, and `X-Cache` Redis caching (`AnalyticsCacheCoordinator`).
  - Added PostgreSQL + Redis integration tests in `apps/api/src/modules/analytics/analytics.test.ts` and verified full suite (`100/100` passing across `31` files).

- **[Phase 10 — Task 10.3]**
  - Implemented `apps/api/src/modules/admin/` (`admin.types.ts`, `admin.schema.ts`, `admin.repository.ts`, `admin.service.ts`, `admin.controller.ts`, `admin.routes.ts`) and wired `/api/v1/admin` in `apps/api/src/app.ts` with `ADMIN`-only RBAC.
  - Added admin user oversight & role/activation controls (blocking self-demotion/self-deactivation and atomically revoking active `RefreshToken` sessions upon suspension), platform event oversight/cancellation moderation (invalidating `EventCacheCoordinator` + `AnalyticsCacheCoordinator`), platform booking filters, and `audit_logs` querying.
  - Added PostgreSQL + Redis integration tests in `apps/api/src/modules/admin/admin.test.ts` and verified full suite (`103/103` passing across `32` files).

- **[Phase 10 — Task 10.4]**
  - Added frontend typed API clients (`apps/web/src/lib/analytics-api.ts`, `apps/web/src/lib/admin-api.ts`) with Vitest unit test coverage (`analytics-api.test.ts`, `admin-api.test.ts`).
  - Added `ADMIN`-only navigation link in `apps/web/src/components/navbar.tsx` and built `/admin` (`apps/web/src/app/admin/page.tsx`) backed by modular components (`AnalyticsOverviewSection`, `AdminManagementTabs`) with date/event filtering, KPI summary cards, payment breakdown, UTC daily booking/revenue trends, event occupancy & revenue table, and User/Event/Booking/Audit Log management tabs.
  - Verified `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm --filter @eventx/web test` (`23/23` across `8` files), and Next.js production build (`13/13` routes including `/admin`).

- **[Phase 10 — Task 10.5]**
  - Created `docs/architecture/analytics.md` and linked it in `docs/architecture/README.md` documenting OLTP isolation, SQL aggregation design, analytics DB indexes, short-TTL `AnalyticsCacheCoordinator`, RBAC, session revocation, and `AuditLog` tracking.
  - Ran full monorepo verification (`pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build`, Docker Compose health, Prisma migration status, and `pnpm test`) and closed Phase 10.

- **[Phase 11 — Task 11.1]**
  - Added cross-module failure-injection & reliability integration suite in `apps/api/src/reliability.test.ts` and documented the test matrix in `tests/integration/README.md`.
  - Verified Redis outage graceful degradation (rate limiter fail-open, `X-Cache: BYPASS`, atomic PostgreSQL holds), RabbitMQ outage outbox durability + worker recovery, payment gateway timeout isolation (`503` circuit trip without seat lock corruption), reservation expiry racing during payment (auto-refund when re-held), and PostgreSQL connection failure (`503` degraded `/ready` + production stack/host redaction).

- **[Phase 11 — Task 11.2]**
  - Configured React Testing Library (`@testing-library/react`, `@testing-library/jest-dom`, `jsdom`) and `esbuild: { jsx: 'automatic' }` inside `apps/web/vitest.config.ts` and `apps/web/src/test-setup.ts`.
  - Added React component tests (`navbar.test.tsx`, `event-card.test.tsx`, `seat-availability-grid.test.tsx`, `analytics-overview-section.test.tsx`) verifying role-based navigation links, seat map selection/subtotal/disabled guards, and admin KPI/table rendering (`30/30` web tests passing across `12` files).

- **[Phase 11 — Task 11.3]**
  - Installed `@playwright/test` + Chromium and configured `playwright.config.ts` + root `test:e2e` script launching live production `api` (`:4000`) and `web` (`:3000`) servers.
  - Added `tests/e2e/booking-and-admin.spec.ts` verifying full browser user journeys end-to-end: `/events` search -> customer `/register` -> 2-seat `$60.00` hold on `/events/[slug]` -> `/bookings/[id]` checkout & signed sandbox webhook settlement -> `/bookings` & `/payments` verification -> `/admin` event analytics & user lookup (`1/1` Playwright Chromium spec passed in `16.0s`).

- **[Phase 11 — Task 11.4]**
  - Added optional `AUTH_RATE_LIMIT_MAX` and `API_WRITE_RATE_LIMIT_MAX` env overrides in `apps/api/src/config/env.ts`, `apps/api/src/app.ts`, and `docker-compose.scale.yml` (preserving strict `30` / `60` defaults while enabling single-IP load saturation benchmarks).
  - Implemented `tests/load/` scripts (`browse-events.js`, `seat-contention.js`, `mixed-checkout-scale.js`, `run-load-suite.ts`, `README.md`) executed via `grafana/k6:latest` against live Nginx + `api-1` + `api-2`.
  - Measured (`runTag=0b5b9824`): `browse-events` `660.64 req/s` (`avg 62.45ms`, `p95 158.83ms`, `p99 216.97ms`, `99.63%` cache hit, `0%` errors); `seat-contention` `1,000` concurrent race requests at `379.38 req/s` (`1` `201 Created`, `999` `409 Conflict`, `0` duplicates, `p99 407.53ms`); `mixed-checkout-scale` `60/60` confirmed checkouts (`avg 113.98ms`, `p95 264.51ms`, `p99 306.70ms`, `0%` errors, `1,757.89ms` outbox relay avg, `33.96ms` notification consumer avg).

- **[Phase 11 — Task 11.5]**
  - Published `docs/testing/PHASE_11_RELIABILITY_REPORT.md` summarizing the full 10-scenario verification matrix, measured `k6` throughput/latency/cache/DB/queue metrics, and explicit known limitations.
  - Ran final verification across `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build`, `pnpm test` (`118` tests across `39` files), and Playwright E2E (`pnpm test:e2e`), closing Phase 11.

- **[Phase 12 — Task 12.1]**
  - Installed `prom-client@15.1.3` in `apps/api` and implemented `MetricsCollector` (`apps/api/src/infrastructure/metrics.ts`) with per-app Prometheus `Registry`, Node.js default metrics (`eventx_nodejs_` prefix), HTTP request counters & duration histograms with low-cardinality route normalization, live cache hit/miss/ratio gauges, circuit-breaker snapshot gauges, and `eventx_app_draining`.
  - Wired `metrics.middleware` and mounted `GET /metrics` and `GET /api/v1/metrics` in `apps/api/src/app.ts`; verified with Supertest coverage in `apps/api/src/infrastructure/metrics.test.ts`.
  - Added Prometheus scrape configuration (`infrastructure/monitoring/prometheus.yml`) and Grafana provisioning (`infrastructure/monitoring/grafana/provisioning/datasources/prometheus.yml`, `infrastructure/monitoring/grafana/provisioning/dashboards/dashboards.yml`, `infrastructure/monitoring/grafana/dashboards/eventx-overview.json`, and `infrastructure/monitoring/README.md`).

- **[Phase 12 — Task 12.2]**
  - Enabled opt-in Next.js standalone build output (`NEXT_OUTPUT_STANDALONE=true`) in `apps/web/next.config.ts` and updated `.dockerignore` to allow building `apps/web` inside Docker while avoiding Windows local symlink `EPERM`.
  - Hardened `infrastructure/docker/api.Dockerfile` with OCI labels and a dedicated `migrator` target (`prisma migrate deploy`), and created `infrastructure/docker/web.Dockerfile` producing a `325MB` non-root standalone runtime image (`eventx-web:prod`).
  - Created isolated `docker-compose.prod.yml` (`name: eventx-prod`) orchestrating `postgres`, password-protected `redis`, `rabbitmq`, one-shot `migrate`, hardened `api-1` & `api-2`, `web`, `nginx`, `prometheus`, and `grafana`, plus updated `infrastructure/docker/README.md` and Grafana dashboard mount (`/var/lib/grafana/dashboards`).
  - Verified full Docker image builds and live Compose stack health (`postgres`, `redis`, `rabbitmq`, `migrate` exit `0`, `api-1`, `api-2`, `web`, `nginx`, `prometheus` scraping `api-1`/`api-2`, and `grafana` serving provisioned `EventX API & Resilience Overview` dashboard).

- **[Phase 12 — Task 12.3]**
  - Created `infrastructure/nginx/nginx.prod.conf` routing `/` and `/_next/static/` -> `eventx_web` (`web:3000`), `/api/`, `/health`, and `/ready` -> `eventx_api` (`api-1:4000`, `api-2:4000`), blocking external `/metrics` & `/api/v1/metrics` (`403`), enabling gzip compression, `server_tokens off`, immutable asset caching, and security response headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`), and updated `infrastructure/nginx/README.md`.
  - Created `.env.production.example` documenting strict production secret/env configuration and updated `.gitignore` + `.dockerignore` (`!.env.production.example`) while keeping `.env.production` ignored.
  - Wired `nginx.prod.conf` into `docker-compose.prod.yml` and verified live edge routing (`nginx -t`, `GET /` `200 OK`, `GET /api/v1/events` round-robin across `api-1`/`api-2`, `GET /ready` `200 OK`, `GET /metrics` & `/api/v1/metrics` `403`, and internal Prometheus scraping active).

- **[Phase 12 — Task 12.4]**
  - Created `.github/workflows/ci.yml` automating four CI stages on `main` pushes and PRs: `quality` (typecheck, lint, prettier, full workspace build, shared-types & web tests), `integration` (`postgres:16-alpine`, `redis:7-alpine`, `rabbitmq:3.13-management-alpine` + Prisma migrate + `@eventx/api` integration/concurrency suite), `e2e` (Playwright Chromium suite with failure report upload), and `docker-verify` (Compose validation + Buildx builds for `api`, `migrator`, and `web`).
  - Implemented `scripts/verify-prod-deploy.mjs` and wired `pnpm infra:prod:verify` in root `package.json` to validate Docker Compose config, one-shot `migrate` exit status `0`, container health, Nginx edge routing, `/ready`, API upstream load balancing, blocked public `/metrics`, Prometheus active targets, and Grafana `/api/health`; verified end-to-end against live `eventx-prod`.

- **[Phase 12 — Task 12.5]**
  - Authored `docs/operations/BACKUP_AND_RECOVERY.md` defining PostgreSQL `pg_dump -Fc` backup/restore procedures, WAL/PITR upgrade path, Redis AOF ephemeral recovery, RabbitMQ DLQ + Outbox replay, schema migration safety rules, and RPO/RTO targets.
  - Authored `docs/security/SECURITY_REVIEW.md` auditing OWASP API Security Top 10 (2023) controls across the codebase alongside explicit production limitations (upstream TLS termination, live payment/SMTP adapter swap, multi-AZ HA managed datastores).
  - Created `docs/diagrams/deployment-architecture.md` and updated root `README.md` with production stack setup, workspace commands, and full documentation links.
  - Executed final full-workspace verification across `typecheck`, `lint`, `format:check`, `build`, `pnpm test`, and Playwright `pnpm test:e2e`, closing Phase 12.

## Pending Tasks (Phase 0)

- None — Phase 0 deliverables are complete.

## Pending Tasks (Phase 1)

- None — Phase 1 deliverables and live verification gates are complete.

## Pending Tasks (Phase 2)

- None — Phase 2 deliverables and verification gates are complete.

## Pending Tasks (Phase 3)

- None — Phase 3 deliverables and verification gates are complete.

## Pending Tasks (Phase 4)

- None — Phase 4 deliverables and verification gates are complete.

## Pending Tasks (Phase 5)

- None — Phase 5 deliverables and verification gates are complete.

## Pending Tasks (Phase 6)

- None — Phase 6 deliverables and verification gates are complete.

## Pending Tasks (Phase 7)

- None — Phase 7 deliverables and verification gates are complete.

## Pending Tasks (Phase 8)

- None — Phase 8 deliverables and verification gates are complete.

## Pending Tasks (Phase 9)

- None — Phase 9 deliverables and verification gates are complete.

## Pending Tasks (Phase 10)

- None — Phase 10 deliverables and verification gates are complete.

## Pending Tasks (Phase 11)

- None — Phase 11 deliverables and verification gates are complete.

## Pending Tasks (Phase 12)

- None — Phase 12 deliverables and verification gates are complete.

---

## Technical Decisions Logged So Far

1. **Modular Monolith First**: Enforce strict module separation (`auth`, `users`, `venues`, `events`, `inventory`, `bookings`, `payments`, `notifications`, `analytics`, `admin`) before considering microservice extraction.
2. **PostgreSQL as Authoritative Source of Truth**: Seat ownership and payment state transitions rely on PostgreSQL ACID transactions, deterministic row-level locks, and unique constraints; Redis is used strictly for ephemeral holds/caching/rate limiting.
3. **Integer Minor Currency Units**: Store all prices and monetary totals as integers (cents/paise) to avoid floating-point precision errors.
4. **Git Workflow**: Local commits per verified task; remote pushes to `origin` (`https://github.com/sagarkumarpatel/EventX.git`) require explicit user approval.

---

## Failed Tests / Known Bugs

- None. (Docker PostgreSQL maps host port `5433` -> container `5432` to coexist cleanly with local `postgresql-x64-18` on `5432`.)

---

## Next Recommended Task

- **None — Roadmap Complete (Phases 0–12)**: Review final documentation/tests and approve pushing Phase 12 commits to `origin/main` when ready for cloud deployment.
