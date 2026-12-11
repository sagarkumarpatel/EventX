# EventX — Production Deployment & CI/CD Architecture

## 1. Production Container & Network Topology (`docker-compose.prod.yml`)

```mermaid
flowchart TB
    Users["Browsers & API Clients"] -->|HTTPS via Cloud LB / TLS Edge| Nginx["Nginx Edge Proxy (nginx.prod.conf :8080/:80)"]

    subgraph PublicRouting["Edge Routing & Guardrails"]
        Nginx -->|"/_next/static/* & /*"| Web["Next.js Standalone (eventx-web:prod :3000, non-root)"]
        Nginx -->|"/api/*, /health, /ready"| ApiPool["Round-Robin API Upstream (keepalive 32)"]
        Nginx -->|"/metrics & /api/v1/metrics"| Blocked["403 Forbidden (External Scrape Blocked)"]
    end

    subgraph AppTier["Stateless API Tier (init: true, cap_drop: ALL, no-new-privileges)"]
        ApiPool --> Api1["api-1 (eventx-api:prod :4000)"]
        ApiPool --> Api2["api-2 (eventx-api:prod :4000)"]
    end

    subgraph InitAndData["Internal Network (eventx-prod-network, No Public Ports)"]
        Migrate["One-Shot Migrator (target=migrator, prisma migrate deploy -> exit 0)"] -->|Schema Ready Gate| Api1
        Migrate -->|Schema Ready Gate| Api2
        Migrate --> PG[("PostgreSQL 16 (ACID Authoritative Store)")]
        Api1 & Api2 -->|Prisma Pool <= 15 + FOR UPDATE| PG
        Api1 & Api2 -->|Cache + Lua Rate Limit + Hold TTL| Redis[("Redis 7 (--requirepass + AOF)")]
        Api1 & Api2 -->|Outbox Relay + Consumer Workers| RMQ["RabbitMQ 3.13 (Durable Exchanges + DLQ)"]
    end

    subgraph Observability["Loopback-Bound Monitoring (127.0.0.1 only)"]
        Prom["Prometheus v2.55.1 (127.0.0.1:9090)"] -->|Internal /metrics 10s scrape| Api1 & Api2
        Grafana["Grafana 11.5.2 (127.0.0.1:3001)"] -->|Queries EventX Overview Dashboard| Prom
    end
```

---

## 2. CI/CD Pipeline Flow (`.github/workflows/ci.yml`)

```mermaid
flowchart LR
    Trigger["Push / PR -> main"] --> Quality["quality: typecheck, lint, format, build, shared-types & web tests"]
    Quality --> Integration["integration: Postgres 16 + Redis 7 + RabbitMQ 3.13 -> migrate -> @eventx/api (88 tests)"]
    Integration --> E2E["e2e: Chromium Playwright Full User & Admin Journey"]
    Quality --> DockerVerify["docker-verify: Compose config + Buildx builds (api, migrator, web)"]
```
