# EventX Infrastructure & Docker Guide

This directory houses production Dockerfiles, Nginx reverse proxy configs, and Prometheus/Grafana monitoring configurations.

## Dockerfiles

- [`api.Dockerfile`](./api.Dockerfile): Multi-stage Alpine build producing:
  - `migrator` target (`prisma migrate deploy` one-shot runner)
  - `runtime` target (default non-root `node` production image running `dist/server.js` with `/health` `HEALTHCHECK`)
- [`web.Dockerfile`](./web.Dockerfile): Multi-stage Alpine build using Next.js `standalone` output (`NEXT_OUTPUT_STANDALONE=true`) running as non-root `node` with `/` `HEALTHCHECK`.

## Local Development Services (`docker-compose.yml`)

| Service | Image | Ports | Health Check |
| :--- | :--- | :--- | :--- |
| PostgreSQL 16 | `postgres:16-alpine` | `5433` (host) -> `5432` (container) | `pg_isready` |
| Redis 7 | `redis:7-alpine` | `6379` | `redis-cli ping` |
| RabbitMQ 3.13 | `rabbitmq:3.13-management-alpine` | `5672` (AMQP), `15672` (UI) | `rabbitmq-diagnostics -q ping` |

## Production Compose Stack (`docker-compose.prod.yml`)

Includes internal `postgres`, password-protected `redis`, `rabbitmq`, one-shot `migrate`, scaled `api-1` & `api-2`, `web`, `nginx`, `prometheus`, and `grafana`. Critical secrets (`POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `RABBITMQ_PASSWORD`, `JWT_ACCESS_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `GRAFANA_ADMIN_PASSWORD`) must be supplied via `--env-file` or environment variables.

```bash
# Build production images and validate compose configuration
docker compose --env-file .env.production -f docker-compose.prod.yml config

# Start production stack
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build --wait

# Check container status and health
docker compose -f docker-compose.prod.yml ps

# Stop production stack cleanly
docker compose -f docker-compose.prod.yml down
```
