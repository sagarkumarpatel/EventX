# EventX — Backup & Recovery Strategy

This runbook documents data backup, restoration, and disaster recovery procedures for EventX across **PostgreSQL** (authoritative transactional store), **Redis** (cache, hold TTL coordination, rate limits), and **RabbitMQ** (asynchronous messaging).

---

## 1. Recovery Objectives & Data Classification

| Store | Authoritative? | Persistence Mechanism | Suggested RPO Target (Prod Managed) | Suggested RTO Target | Loss Impact |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **PostgreSQL 16** | **Yes** | Docker volume `eventx_prod_postgres_data` / Managed RDS + WAL PITR | `<= 5 minutes` (PITR) / `<= 24 hours` (`pg_dump`) | `<= 30 minutes` | Confirmed bookings, payments, seat inventory, ledger consistency |
| **Redis 7** | **No** | `--appendonly yes` (`eventx_prod_redis_data`) | Best-effort (seconds) | `<= 5 minutes` | Warm caches & sliding rate-limit counters; active holds remain authoritative in PostgreSQL `event_seats` |
| **RabbitMQ 3.13** | **No** (Backed by Outbox) | Durable exchanges/queues + `eventx_prod_rabbitmq_data` | `0` for domain events via `outbox_events` | `<= 10 minutes` | Delayed email delivery only; relay republishes unconfirmed `outbox_events` |

> [!IMPORTANT]
> Even a complete cold restart of Redis or RabbitMQ cannot corrupt seat ownership or lose paid booking confirmations because PostgreSQL stores both `event_seats` locks/bookings and `outbox_events`.

---

## 2. PostgreSQL Logical Backup & Verification

### Create a Timestamped Compressed Dump

```bash
# Inside production Compose stack (streams out of container to host backups directory)
mkdir -p backups
docker exec -t eventx-prod-postgres \
  pg_dump -U "${POSTGRES_USER:-eventx}" -d "${POSTGRES_DB:-eventx}" \
  -Fc --no-owner --no-acl > "backups/eventx_$(date +%Y%m%d_%H%M%S).dump"
```

Verify the dump file is non-empty and readable before relying on it:

```bash
pg_restore --list backups/eventx_YYYYMMDD_HHMMSS.dump | head -n 30
```

### Restore Procedure (Isolated Verification First)

1. Restore into a clean staging/recovery database before overwriting production:

```bash
# Ensure no active API writers are connected before restoring production DB
docker compose --env-file .env.production -f docker-compose.prod.yml stop api-1 api-2

docker exec -i eventx-prod-postgres \
  pg_restore -U "${POSTGRES_USER:-eventx}" -d "${POSTGRES_DB:-eventx}" \
  --clean --if-exists --no-owner --no-acl < backups/eventx_YYYYMMDD_HHMMSS.dump
```

2. Run `prisma migrate status` (never `prisma migrate reset` in production) and restart API replicas:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm migrate \
  pnpm exec prisma migrate status --schema=./prisma/schema.prisma
docker compose --env-file .env.production -f docker-compose.prod.yml start api-1 api-2
```

3. Validate readiness (`GET /ready`) and run post-restore sanity checks (`bookings`, `payments`, `event_seats` reconciliation).

### Cloud Production Upgrade Path (PITR)
For multi-AZ cloud deployments, replace containerized Postgres with Managed PostgreSQL (e.g., AWS RDS / Cloud SQL) with continuous WAL archiving and **Point-in-Time Recovery (PITR)** enabled alongside automated encrypted daily snapshots stored off-site.

---

## 3. Schema Migration Safety Rules

1. Never edit production tables manually or run `prisma db push` / `prisma migrate reset`.
2. Every schema change ships as an immutable versioned SQL file in `prisma/migrations/`.
3. [docker-compose.prod.yml](../../docker-compose.prod.yml) executes the dedicated one-shot `migrate` service (`prisma migrate deploy`) to completion before `api-1` and `api-2` boot—eliminating multi-replica startup migration races.
4. Prefer backward-compatible **expand-and-contract** migrations (add nullable column -> deploy code -> backfill -> add constraint) so older API replicas do not break during rolling restarts.

---

## 4. Redis & RabbitMQ Recovery

- **Redis Failure / Volume Loss**:
  - EventX fails open on Redis cache misses and rate-limiter unavailability (verified in Phase 11 Scenario 4).
  - If Redis restarts with an empty cache volume, event reads fall back cleanly to PostgreSQL and re-warm caches automatically on traffic.
- **RabbitMQ Failure / Dead-Letter Queue (DLQ) Replay**:
  - `OutboxRelayWorker` marks rows `PUBLISHED` only after broker publish confirmation; unacknowledged events remain queued in PostgreSQL `outbox_events` and drain automatically once RabbitMQ recovers (verified in Phase 11 Scenario 5).
  - Inspect failed messages on the notification DLQ via RabbitMQ Management UI (`:15672` locally or SSH tunnel in prod) and requeue cleanly after fixing the downstream email provider issue; `NotificationConsumerWorker` deduplicates via `notifications` idempotency records so replays never send duplicate customer emails.

---

## 5. Recommended Automated Backup Cadence

- **Hourly**: Managed WAL/incremental snapshot + verify `outbox_events` `FAILED` count is `0`.
- **Daily**: Encrypted off-host `pg_dump -Fc` upload (retained 30 days) + automated restore test into an ephemeral container once per week.
- **Pre-Release**: Mandatory snapshot immediately before executing `migrate` on breaking or large table migrations.
