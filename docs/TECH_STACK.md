# EventX — Technology Stack & Rationale

All major layers use **TypeScript** for end-to-end type safety across shared DTOs, API contracts, and UI components.

---

## 1. Frontend (`apps/web`)

| Technology | Role | Why Chosen |
| :--- | :--- | :--- |
| **Next.js (App Router)** | React framework, routing, SSR/CSR | SEO-friendly public event discovery pages + rich client interactivity for interactive seat maps and dashboards. |
| **TypeScript (Strict)** | Static typing | Catches contract mismatches early; shares DTOs via `@eventx/shared-types`. |
| **Tailwind CSS** | Utility-first styling | Fast, consistent responsive design tokens and accessible component styling. |
| **TanStack Query** | Server state & caching | Declarative fetching, background refetching, cache invalidation, and clean loading/error states. |
| **React Hook Form + Zod** | Form state & validation | Minimal re-renders with schema-driven validation aligned with backend Zod schemas. |
| **Axios / Typed Fetch Client** | Centralized HTTP client | Interceptors for auth token refresh, request correlation, and uniform error normalization. |

---

## 2. Backend (`apps/api`)

| Technology | Role | Why Chosen |
| :--- | :--- | :--- |
| **Node.js + Express.js** | HTTP server & middleware pipeline | Mature ecosystem, explicit control over middleware ordering, streaming/raw body handling for payment webhooks, and easy horizontal scaling. |
| **TypeScript (Strict)** | Type safety | Clear module boundaries and compile-time verification of service/repository interfaces. |
| **Prisma ORM + Raw SQL** | Schema migrations & DB access | Declarative schema + reproducible migrations, paired with `$queryRaw` for `SELECT ... FOR UPDATE` row-level locking where needed. |
| **Zod** | Runtime validation | Validates `env` variables, `req.body`, `req.params`, and `req.query` at system boundaries. |
| **JWT + Argon2 / bcrypt** | Stateless access + secure password hashing | Short-lived JWTs for fast verification across API instances; Argon2/bcrypt for brute-force-resistant password hashing; SHA-256 hashed refresh tokens in DB. |
| **Pino** | Structured JSON logging | Low-overhead, production-grade structured logging with request ID correlation. |

---

## 3. Databases & Infrastructure

| Technology | Role | Why Chosen |
| :--- | :--- | :--- |
| **PostgreSQL 16** | Authoritative primary database | Full ACID compliance, `SELECT ... FOR UPDATE` row locking, partial/composite unique constraints, and strong relational integrity. |
| **Redis 7** | Caching, TTL coordination, rate limiting | Sub-millisecond reads for event catalogs, distributed rate limiting across Express instances, and temporary hold tracking. |
| **RabbitMQ 3.13** | Asynchronous message broker | Durable exchanges/queues, manual consumer acknowledgements, retry policies, and dead-letter queues (DLQs) for reliable background jobs. |
| **Docker & Docker Compose** | Local & reproducible environments | Consistent Postgres/Redis/RabbitMQ/Nginx/monitoring stack across developer machines and deployments. |
| **Nginx** | Reverse proxy & load balancer | Distributes traffic across multiple stateless Express instances, handles TLS termination and static/API routing. |

---

## 4. Testing & Observability

| Tool | Purpose |
| :--- | :--- |
| **Vitest / Jest + Supertest** | Fast unit, module, and HTTP integration tests (including parallel concurrency race-condition tests). |
| **React Testing Library** | Component and user-interaction tests for critical booking/auth UI flows. |
| **Playwright** | End-to-end browser verification from event discovery through checkout. |
| **k6** | Scriptable load & stress testing to measure RPS, p95/p99 latency, error rates, and concurrency safety. |
| **Swagger / OpenAPI** | Living REST API specification and interactive docs. |
| **Prometheus + Grafana** | Metrics scraping (HTTP latency, DB/cache/queue health) and operational dashboards. |
