# EventX — Scalable Event Ticket Booking Platform

**EventX** is a production-oriented, TypeScript full-stack event ticket booking platform designed to handle high-concurrency ticket drops safely without double booking or overselling.

## Architecture Highlights

- **Modular Monolith Backend (`apps/api`)**: Node.js + Express + TypeScript with strict module boundaries (`auth`, `users`, `venues`, `events`, `inventory`, `bookings`, `payments`, `notifications`, `analytics`, `admin`).
- **Frontend (`apps/web`)**: Next.js App Router + React + TypeScript + Tailwind CSS + TanStack Query + React Hook Form + Zod.
- **Shared Packages (`packages/`)**: `@eventx/config` (TypeScript presets) and `@eventx/shared-types` (domain enums & API response envelopes).
- **Authoritative Data & Messaging**:
  - **PostgreSQL 16 (Prisma ORM)**: Source of truth with ACID transactions, row-level locking (`SELECT ... FOR UPDATE`), unique constraints, and integer minor currency units.
  - **Redis 7**: Caching, temporary hold coordination, and distributed rate limiting.
  - **RabbitMQ 3.13**: Asynchronous event processing via the Transactional Outbox pattern with retries and Dead-Letter Queues (DLQs).

## Quick Start (Local Development)

### Prerequisites
- Node.js >= 20
- pnpm >= 9
- Docker & Docker Compose

### 1. Environment Setup
```bash
cp .env.example .env
pnpm install
```

### 2. Start Infrastructure (PostgreSQL, Redis, RabbitMQ)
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
pnpm dev:api   # http://localhost:4000 (/health, /ready)
pnpm dev:web   # http://localhost:3000

# Or together
pnpm dev
```

## Workspace Commands

| Command | Description |
| :--- | :--- |
| `pnpm build` | Build `@eventx/shared-types`, `@eventx/api`, and `@eventx/web` |
| `pnpm typecheck` | Run TypeScript typechecks across all workspaces |
| `pnpm lint` | Run ESLint across the repository |
| `pnpm format:check` | Verify Prettier formatting |
| `pnpm test` | Run Vitest unit & integration tests across workspaces |
| `pnpm infra:up` / `infra:down` | Start / stop Postgres, Redis, and RabbitMQ containers |
| `pnpm db:generate` / `db:migrate` | Generate Prisma Client / apply schema migrations |

## Documentation

- [Project Overview](./docs/PROJECT_OVERVIEW.md)
- [Requirements & RBAC](./docs/REQUIREMENTS.md)
- [System Architecture](./docs/ARCHITECTURE.md)
- [Architecture & ER Diagrams](./docs/diagrams/architecture-and-er.md)
- [Architecture Decision Records (ADRs)](./docs/decisions/README.md)
- [Development Roadmap](./docs/DEVELOPMENT_ROADMAP.md)
- [Project Progress Tracker](./docs/PROJECT_PROGRESS.md)
