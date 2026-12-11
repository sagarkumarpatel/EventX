# EventX — Phase 8 Caching & Database Performance Report

Measured on **2026-12-11** against local Docker Compose infrastructure (`postgres:16-alpine` on host port `5433`, `redis:7-alpine` on port `6379`) using live HTTP loopback requests through Express (`apps/api/src/app.ts`) and Prisma Client.

---

## 1. Environment & Dataset Scope

- **Seeded Data**: `40` published events, `1` venue, `21` confirmed bookings across top `6` events.
- **Iterations**: `100` sequential HTTP requests per endpoint for uncached baseline (`X-Cache: BYPASS`) vs. Redis-cached (`1` cold `MISS` + `99` warm `HIT`).
- **Configured TTLs**:
  - `EVENT_CACHE_TTL_SECONDS=120`
  - `EVENT_LIST_CACHE_TTL_SECONDS=60`
  - `POPULAR_EVENTS_CACHE_TTL_SECONDS=180`

---

## 2. Endpoint Latency Comparison (PostgreSQL Direct vs. Redis Cache)

| Endpoint | Mode | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Avg Speedup |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `GET /api/v1/events/:id` | Uncached (`BYPASS` × 100) | `5.00` | `4.38` | `9.07` | `20.23` | — |
| `GET /api/v1/events/:id` | Cached (`1 MISS`, `99 HIT`) | `2.31` | `2.02` | `3.71` | `17.59` | **2.16×** |
| `GET /api/v1/events?q=<tag>&limit=20` | Uncached (`BYPASS` × 100) | `8.81` | `7.98` | `14.57` | `19.63` | — |
| `GET /api/v1/events?q=<tag>&limit=20` | Cached (`1 MISS`, `99 HIT`) | `3.45` | `3.00` | `6.15` | `9.61` | **2.55×** |
| `GET /api/v1/events/popular?limit=6` | Uncached (`BYPASS` × 100) | `7.54` | `7.15` | `11.74` | `12.79` | — |
| `GET /api/v1/events/popular?limit=6` | Cached (`1 MISS`, `99 HIT`) | `2.88` | `2.33` | `5.74` | `6.75` | **2.62×** |

### Cache Telemetry Snapshot (`GET /api/v1/health/cache`)

```json
{
  "hits": 297,
  "misses": 3,
  "bypasses": 0,
  "sets": 4,
  "invalidations": 0,
  "hitRate": 0.99
}
```

(`sets: 4` reflects dual ID + slug cache keys populated on the single event detail miss, plus list and popular keys.)

---

## 3. PostgreSQL Index & Query Optimization (`20261211043315_phase8_performance_indexes`)

### Added Extension & Indexes

- **`pg_trgm` GIN Trigram Indexes** (eliminating full sequential scans on case-insensitive `ILIKE '%q%'` search):
  - `events_title_trgm_idx` (`events.title gin_trgm_ops`)
  - `events_category_trgm_idx` (`events.category gin_trgm_ops`)
  - `venues_name_trgm_idx` (`venues.name gin_trgm_ops`)
  - `venues_city_trgm_idx` (`venues.city gin_trgm_ops`)
- **Composite B-Tree Indexes** (aligning filter + sort predicates):
  - `events_status_ends_at_starts_at_idx` (`events(status, ends_at, starts_at)`) — popular/upcoming published discovery
  - `events_organizer_id_created_at_idx` & `events_organizer_id_status_created_at_idx` — organizer dashboard pagination
  - `bookings_user_id_status_created_at_idx` — status-filtered customer booking history
  - `payments_user_id_status_created_at_idx` — status-filtered customer payment history
  - `notifications_user_id_status_created_at_idx` — status-filtered notifications inbox

### Observed `EXPLAIN ANALYZE` Verification

- **Before (`Seq Scan on events`)**: `Filter: ((title)::text ~~* '%symphony%'::text)` scanned rows sequentially.
- **After (`Bitmap Index Scan on events_title_trgm_idx`, with `SET enable_seqscan = OFF`)**:
  - `Bitmap Heap Scan on events` -> `Bitmap Index Scan on events_title_trgm_idx` (`Index Cond: ((title)::text ~~* '%symphony%'::text)`), Execution Time: `0.351 ms`.
- **Pagination `COUNT(*)` Reduction**: `EventRepository.resolvePaginatedTotal` skips the redundant `SELECT COUNT(*)` round-trip whenever a query returns fewer than `limit` rows (`returnedCount > 0 || page === 1`), cutting database queries in half on partial/final pages.

---

## 4. Known Scope & Limitations

- Local Docker loopback numbers reflect small table sizes (`~40` events) and co-located Redis/PostgreSQL; absolute gains scale further under concurrent network traffic and larger multi-thousand-row catalogs.
- Booking creation (`POST /api/v1/bookings`), hold expiration, and payment webhooks intentionally bypass Redis look-aside caches and execute directly against authoritative PostgreSQL `SELECT ... FOR UPDATE` row locks.
