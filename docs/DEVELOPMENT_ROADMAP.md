# EventX — Development Roadmap

Each phase follows a strict gate: **Plan → Implement Small Tasks → Test → Verify → Document → Local Commit → Explicit Approval**.

| Phase | Title | Core Deliverables | Exit Gate / Verification |
| :---: | :--- | :--- | :--- |
| **0** | Architecture & Project Planning | Overview, Requirements, Architecture, Tech Stack, Roadmap, ER/System Diagrams, ADRs, Progress Tracker | Planning docs reviewed and approved |
| **1** | Project Foundation & Infrastructure | pnpm monorepo, Next.js (`apps/web`), Express (`apps/api`), shared TS/ESLint config, Docker Compose (Postgres, Redis, RabbitMQ), Prisma init + migration, `/health` & `/ready` | Both apps start, containers healthy, DB/Redis/RabbitMQ verified |
| **2** | Authentication & Authorization | Registration, login, logout, Argon2/bcrypt, JWT + rotating hashed refresh tokens, RBAC (`CUSTOMER`, `ORGANIZER`, `ADMIN`), auth rate limits | Auth integration tests + RBAC + rotation/reuse detection pass |
| **3** | Event & Venue Management | Venue & seating layout CRUD, Event CRUD, publish/cancel lifecycle, search/filter/pagination, organizer ownership checks | CRUD + authorization + pagination + DB constraint tests pass |
| **4** | Seat Inventory Management | Venue seat creation, event-specific `event_seats` generation on publish, pricing tiers, availability API, state rules | Duplicate seat inventory blocked; availability & isolation tested |
| **5** | Booking & Reservation Engine | Atomic multi-seat holds (`SELECT ... FOR UPDATE`), `Idempotency-Key`, Redis TTL coordination, expiration cleanup worker | Parallel concurrency tests prove zero double-booking; expiry safe |
| **6** | Payment Integration | Provider adapter (sandbox), payment intents, signature-verified webhooks, duplicate webhook guard, retries, refunds, late-payment recovery | Payment state machine + duplicate webhook + late-payment tests pass |
| **7** | Asynchronous Messaging & Notifications | Transactional outbox table + relay, RabbitMQ exchanges/queues/DLQ, idempotent email/notification consumers | Notifications decoupled from checkout; retries & DLQ verified |
| **8** | Caching & Performance Optimization | Redis cache-aside for event lists/details, explicit cache invalidation, DB query indexes & pagination tuning | Cache hit/miss observable; before/after query latency measured |
| **9** | Scalability & Distributed Systems | Multiple `apps/api` instances behind Nginx, Redis rate limiting, circuit breakers, backoff+jitter retries, DB pooling, graceful shutdown | Multi-instance routing, failover, and distributed rate limiting verified |
| **10** | Admin Dashboard & Analytics | Admin/Organizer analytics endpoints & UI (revenue, bookings, occupancy, payment stats, audit logs), query isolation | Admin-only access enforced; aggregation accuracy & latency verified |
| **11** | Testing & Reliability | Full unit/integration/E2E suite, failure-injection tests (Redis/RabbitMQ/timeout/DB), k6 load test suite & report | Zero duplicate confirmed seats under k6; real metrics documented |
| **12** | Deployment & Production Readiness | Production Dockerfiles, CI/CD, migrations, Nginx, Prometheus + Grafana dashboards, backup/recovery runbook, security review | Deployed/runnable prod stack with logs, metrics, and runbooks |
