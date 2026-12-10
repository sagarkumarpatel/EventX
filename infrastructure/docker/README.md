# EventX Local Infrastructure

This directory houses Docker, Nginx (Phase 9/12), and Prometheus/Grafana monitoring (Phase 12) configurations.

## Local Development Services (`docker-compose.yml`)

| Service | Image | Ports | Health Check |
| :--- | :--- | :--- | :--- |
| PostgreSQL 16 | `postgres:16-alpine` | `5433` (host) -> `5432` (container) | `pg_isready` |
| Redis 7 | `redis:7-alpine` | `6379` | `redis-cli ping` |
| RabbitMQ 3.13 | `rabbitmq:3.13-management-alpine` | `5672` (AMQP), `15672` (UI) | `rabbitmq-diagnostics -q ping` |

## Common Commands

```bash
# Start all infrastructure services in background
docker compose up -d

# Check container status and health
docker compose ps

# Tail logs for a specific service
docker compose logs -f postgres

# Stop containers (preserves volumes)
docker compose down
```
