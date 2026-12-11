# EventX — Scalable Event Ticket Booking Platform

**EventX** is a production-oriented, TypeScript full-stack event ticket booking platform designed to handle high-concurrency ticket drops safely without double booking or overselling.

## Architecture Highlights

- **Modular Monolith Backend (`apps/api`)**: Node.js + Express + TypeScript with strict module boundaries (`auth`, `users`, `venues`, `events`, `inventory`, `bookings`, `payments`, `notifications`, `analytics`, `admin`).
- **Frontend (`apps/web`)**: Next.js App Router + React + TypeScript + Tailwind CSS + TanStack Query + React Hook Form + Zod (supporting standalone production Docker builds).
- **Shared Packages (`packages/`)**: `@eventx/config` (TypeScript presets) and `@eventx/shared-types` (domain enums & API response envelopes).
- **Authoritative Data & Messaging**:
  - **PostgreSQL 16 (Prisma ORM)**: Source of truth with ACID transactions, deterministic row-level locking (`SELECT ... FOR UPDATE`), unique constraints, and integer minor currency units.
  - **Redis 7**: Look-aside caching, temporary hold TTL coordination, and distributed Lua-backed rate limiting.
  - **RabbitMQ 3.13**: Asynchronous notifications via the Transactional Outbox pattern (`outbox_events`) with exponential retries and Dead-Letter Queues (DLQs).
- **Scalability, Edge Proxy & Observability**:
  - **Nginx**: Edge reverse proxy (`nginx.prod.conf`) routing `/` to Next.js and `/api/*` across horizontal API replicas while blocking public `/metrics` access (`403`).
  - **Prometheus & Grafana**: Auto-provisioned scraping (`api-1`, `api-2`) and pre-built `EventX API & Resilience Overview` dashboard.
  - **CI/CD**: Automated GitHub Actions workflow (`.github/workflows/ci.yml`) covering quality gates, PostgreSQL/Redis/RabbitMQ integration tests, Playwright Chromium E2E, and multi-stage Docker builds.

---

## Quick Start (Local Development)

### Prerequisites
- Node.js >= 20 (tested on Node 22)
- pnpm >= 9 (`10.30.3`)
- Docker & Docker Compose

### 1. Environment Setup
```bash
cp .env.example .env
pnpm install
```

### 2. Start Local Infrastructure (PostgreSQL, Redis, RabbitMQ)
```bash
pnpm infra:up
pnpm infra:ps
```

### 3. Generate Prisma Client & Apply Migrations
```bash
pnpm db:generate
pnpm db:migrate
```

### 4. Run Backend and Frontend
Run both concurrently, or separately in different terminals:
```bash
# Separate terminals
pnpm dev:api   # http://localhost:4000 (/health, /ready, /metrics)
pnpm dev:web   # http://localhost:3000

# Or together
pnpm dev
```

---

## Production Docker Stack

1. Copy and configure production secrets (generate strong secrets with `openssl rand -base64 48`):
   ```bash
   cp .env.production.example .env.production
   ```
2. Build and launch the isolated production stack (`postgres`, `redis`, `rabbitmq`, one-shot `migrate`, `api-1`, `api-2`, `web`, `nginx`, `prometheus`, `grafana`):
   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build --wait
   ```
3. Run the automated deployment & migration smoke verification script:
   ```bash
   pnpm infra:prod:verify
   ```
   - Public Edge (Nginx): `http://localhost:8080` (`/` web UI, `/api/v1/*` API load balancer, `/ready`, `/metrics` blocked with `403`)
   - Prometheus (loopback): `http://127.0.0.1:9090`
   - Grafana (loopback): `http://127.0.0.1:3001`

---

## Workspace Commands

| Command | Description |
| :--- | :--- |
| `pnpm build` | Build `@eventx/shared-types`, `@eventx/api`, and `@eventx/web` |
| `pnpm typecheck` | Run TypeScript typechecks across all workspaces |
| `pnpm lint` | Run ESLint across the repository |
| `pnpm format:check` | Verify Prettier formatting |
| `pnpm test` | Run Vitest unit, integration, concurrency, and failure-injection tests |
| `pnpm test:e2e` | Run Playwright end-to-end browser tests |
| `pnpm infra:up` / `infra:down` | Start / stop local Postgres, Redis, and RabbitMQ containers |
| `pnpm infra:prod:verify` | Run automated post-deploy Compose, migration, and HTTP smoke verification |
| `pnpm db:generate` / `db:migrate` | Generate Prisma Client / apply schema migrations |

---

## Documentation

### Core Architecture & Design
- [Project Overview](./docs/PROJECT_OVERVIEW.md)
- [Requirements & RBAC](./docs/REQUIREMENTS.md)
- [System Architecture](./docs/ARCHITECTURE.md)
- [Technology Stack](./docs/TECH_STACK.md)
- [Architecture & ER Diagrams](./docs/diagrams/architecture-and-er.md)
- [Deployment & CI/CD Architecture Diagram](./docs/diagrams/deployment-architecture.md)
- [Architecture Decision Records (ADRs)](./docs/decisions/README.md)

### Testing, Operations & Security
- [Phase 11 Reliability & k6 Load Benchmark Report](./docs/testing/PHASE_11_RELIABILITY_REPORT.md)
- [Backup & Recovery Strategy](./docs/operations/BACKUP_AND_RECOVERY.md)
- [Security Review & Production Limitations](./docs/security/SECURITY_REVIEW.md)
- [Docker Infrastructure Guide](./infrastructure/docker/README.md)
- [Nginx Reverse Proxy Guide](./infrastructure/nginx/README.md)
- [Prometheus & Grafana Monitoring Guide](./infrastructure/monitoring/README.md)
- [Development Roadmap](./docs/DEVELOPMENT_ROADMAP.md)
- [Project Progress Tracker](./docs/PROJECT_PROGRESS.md)
