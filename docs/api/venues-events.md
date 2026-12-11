# EventX — Venues & Events API Reference (v1)

Base URL: `/api/v1`

All responses follow the standard envelope (`success`, `data`, optional `meta`, `requestId`) or (`success: false`, `error`, `requestId`).

---

## Venues Endpoints (`/api/v1/venues`)

### `GET /api/v1/venues`
Public paginated listing of venues.
- **Query Params**: `city` (case-insensitive contains), `page` (default `1`), `limit` (default `20`, max `100`).
- **Responses**: `200 OK` (`VenueDto[]` with `seatCount` and `PaginationMeta`).

### `GET /api/v1/venues/mine`
Returns paginated venues owned by the authenticated organizer/admin.
- **Auth / RBAC**: `Bearer` token + `ORGANIZER` or `ADMIN`.
- **Responses**: `200 OK`, `401 UNAUTHORIZED`, `403 FORBIDDEN`.

### `GET /api/v1/venues/:id`
Public venue details including ordered physical seating layout (`seats`).
- **Responses**: `200 OK` (`VenueWithSeatsDto`), `400 BAD_REQUEST` (invalid UUID), `404 NOT_FOUND`.

### `POST /api/v1/venues`
Creates a new venue owned by the authenticated user.
- **Auth / RBAC**: `Bearer` token + `ORGANIZER` or `ADMIN`.
- **Body**: `{ "name": string, "city": string, "address": string, "totalCapacity": number }`.
- **Responses**: `201 Created` (`VenueDto`), `400 BAD_REQUEST`, `401`, `403`.

### `PATCH /api/v1/venues/:id`
Updates venue details. `totalCapacity` cannot be reduced below existing configured `seatCount`.
- **Auth / RBAC**: `ORGANIZER` (owner only) or `ADMIN`.
- **Responses**: `200 OK`, `400 BAD_REQUEST`, `401`, `403 FORBIDDEN`, `404 NOT_FOUND`.

### `POST /api/v1/venues/:id/seats`
Atomically adds a batch (`1..2000`) of physical seats (`section`, `rowLabel`, `seatNumber`, `seatCategory`) inside a `FOR UPDATE` row-locked transaction on the parent venue.
- **Auth / RBAC**: `ORGANIZER` (owner only) or `ADMIN`.
- **Responses**:
  - `201 Created`: `{ addedCount, seats }`
  - `400 BAD_REQUEST`: Exceeds `totalCapacity` or invalid payload
  - `409 CONFLICT`: Duplicate `(venue_id, section, row_label, seat_number)` intra-batch or in database

---

## Events Endpoints (`/api/v1/events`)

### `GET /api/v1/events`
Public search, filter, and paginated listing of **`PUBLISHED` events only**, ordered by `startsAt ASC`.
- **Query Params**: `q` (matches title/description/category/venue name/city; accelerated by PostgreSQL `pg_trgm` GIN indexes), `category`, `city`, `dateFrom` (ISO UTC), `dateTo` (ISO UTC), `page` (`1`), `limit` (`20`, max `100`).
- **Caching**: Look-aside cached in Redis (`EVENT_LIST_CACHE_TTL_SECONDS=60`) under a versioned list namespace (`events:list:version`). Emits `X-Cache: HIT | MISS | BYPASS`.
- **Responses**: `200 OK` (`EventDto[]` with `venue` summary and `PaginationMeta`).

### `GET /api/v1/events/popular`
Returns upcoming (`endsAt > NOW()`) `PUBLISHED` events ranked by active booking count (`CONFIRMED` and `PENDING_PAYMENT`) descending, then `startsAt ASC`.
- **Query Params**: `limit` (`1..20`, default `6`).
- **Caching**: Look-aside cached in Redis (`POPULAR_EVENTS_CACHE_TTL_SECONDS=180`) under `events:popular:version`. Emits `X-Cache: HIT | MISS | BYPASS`.
- **Responses**: `200 OK` (`PopularEventDto[]`).

### `GET /api/v1/events/mine`
Lists events owned by the authenticated organizer across all statuses (`DRAFT`, `PUBLISHED`, `CANCELLED`).
- **Auth / RBAC**: `Bearer` token + `ORGANIZER` or `ADMIN`.
- **Query Params**: `status?`, `page`, `limit`.

### `GET /api/v1/events/manage/:id`
Fetches any event (including `DRAFT` and `CANCELLED`) for the owning organizer or an admin.
- **Auth / RBAC**: `ORGANIZER` (owner only) or `ADMIN`.

### `GET /api/v1/events/:idOrSlug`
Public lookup of a **`PUBLISHED`** event by UUID or unique `slug`. Unpublished or cancelled events return `404`.
- **Caching**: Look-aside cached in Redis (`EVENT_CACHE_TTL_SECONDS=120`) under both `event:detail:id:<id>` and `event:detail:slug:<slug>`. Emits `X-Cache: HIT | MISS | BYPASS`.
- **Responses**: `200 OK` (`EventDto`), `404 NOT_FOUND`.

### `POST /api/v1/events`
Creates a `DRAFT` event with an auto-generated unique `slug`. Requires a valid `venueId`, `startsAt` in the future, and `endsAt > startsAt`.
- **Auth / RBAC**: `Bearer` token + `ORGANIZER` or `ADMIN`.
- **Responses**: `201 Created` (`EventDto`), `400 BAD_REQUEST`, `401`, `403`, `404` (venue missing).

### `PATCH /api/v1/events/:id`
Updates an event (`CANCELLED` events cannot be edited; `PUBLISHED` events cannot change `venueId`).
- **Auth / RBAC**: `ORGANIZER` (owner only) or `ADMIN`.

### `POST /api/v1/events/:id/publish`
Transitions `DRAFT -> PUBLISHED` after validating:
1. `startsAt > NOW()` and `endsAt > startsAt`.
2. Linked venue has at least `1` configured seat in `venue_seats`.
- **Auth / RBAC**: `ORGANIZER` (owner only) or `ADMIN`.
- **Responses**: `200 OK` (`EventDto`), `400 BAD_REQUEST`, `403`, `404`.

### `POST /api/v1/events/:id/cancel`
Transitions `DRAFT | PUBLISHED -> CANCELLED`.
- **Auth / RBAC**: `ORGANIZER` (owner only) or `ADMIN`.
- **Responses**: `200 OK` (`EventDto`), `400 BAD_REQUEST`, `403`, `404`.

---

## Cache Invalidation & Telemetry

- **Automatic Invalidation**:
  - `PATCH /api/v1/events/:id`, `POST /api/v1/events/:id/publish`, and `POST /api/v1/events/:id/cancel` delete detail keys (`id` + `slug`) and increment `events:list:version` and `events:popular:version`.
  - `PATCH /api/v1/venues/:id` invalidates cached detail keys for all events hosted at that venue and bumps list/popular versions.
- **Cache Telemetry (`GET /api/v1/health/cache`)**: Returns `CacheStatsDto` (`hits`, `misses`, `bypasses`, `sets`, `invalidations`, `hitRate`).
- **Fail-Open Behavior**: When Redis is unavailable, reads/writes fall back directly to PostgreSQL with `X-Cache: BYPASS`. Seat booking mutations always bypass caches and lock PostgreSQL directly.
