# EventX — Admin Dashboard & Platform Analytics Architecture

EventX separates platform oversight and reporting into two `ADMIN`-only modules inside the modular monolith:
- **`analytics` (`apps/api/src/modules/analytics/`)**: Read-only platform aggregations, UTC daily booking/revenue trends, and per-event occupancy & revenue performance.
- **`admin` (`apps/api/src/modules/admin/`)**: Administrative oversight across users, events, bookings, and `audit_logs`, paired with transactional audit logging and cache invalidation.

---

## 1. Protecting Transactional OLTP Paths

Admin reporting must never block or slow down customer seat holds or payment webhooks:

1. **Unlocked SQL Aggregations (`AnalyticsRepository`)**:
   - All overview, trend, and event performance queries execute unlocked `SELECT ... GROUP BY` and `DATE_TRUNC('day', ... AT TIME ZONE 'UTC')` queries in PostgreSQL—never taking `FOR UPDATE` locks and never streaming unaggregated rows into Node.js.
2. **No Cartesian Joins Across Retries & Seats**:
   - `fetchBookingTrends` queries `bookings` and `payments` independently and merges by UTC `YYYY-MM-DD` key in TypeScript so bookings with failed payment retries are never counted twice.
   - `fetchEventPerformance` paginates `events` first (`LIMIT` / `OFFSET`), then fetches `event_seats`, `bookings`, and `payments` grouped metrics strictly for the current page's event IDs via `WHERE event_id = ANY(...)`.
3. **Dedicated Analytics Indexes (`20261211091046_add_analytics_indexes`)**:
   - `users(role, created_at)`, `users(is_active, created_at)`
   - `bookings(event_id, created_at)`, `bookings(status, created_at)`, `bookings(created_at)`
   - `payments(status, succeeded_at)`, `payments(created_at)`
   - `audit_logs(created_at)`
4. **Short-TTL Redis Look-Aside Caching (`AnalyticsCacheCoordinator`)**:
   - Overview, trends, and event performance (including `PaginationMeta`) are cached in Redis under `analytics:<report>:v<version>:<filterHash>` for `ANALYTICS_CACHE_TTL_SECONDS` (default `30s`).
   - Responses emit `X-Cache: HIT | MISS | BYPASS` and gracefully fall back to PostgreSQL if Redis is unavailable.

---

## 2. Revenue & Minor-Unit Accounting Rules

All revenue fields (`grossRevenueMinor`, `refundedMinor`, `netRevenueMinor`) remain integer minor currency units:
- Only `SUCCEEDED` and `REFUNDED` payments contribute to `grossRevenueMinor` and `refundedMinor` (`netRevenueMinor = grossRevenueMinor - refundedMinor`).
- `FAILED`, `PENDING`, and `PROCESSING` transactions are tracked in `revenue.byStatus` and `failedCount` without inflating gross revenue.
- Multi-currency portfolios expose exact sums per currency in `revenue.byCurrency`.

---

## 3. Administration RBAC, Session Revocation & Audit Logging

All routes under `/api/v1/analytics/*` and `/api/v1/admin/*` require `authenticate` and `requireRole(UserRole.ADMIN)`.

- **User Management (`PATCH /api/v1/admin/users/:id`)**:
  - Blocks self-deactivation and self-role-demotion (`400 BadRequestError`).
  - When suspending (`isActive: false`), atomically updates `users.is_active`, revokes all active `refresh_tokens` (`revoked_at = NOW()`), and inserts an `ADMIN_USER_UPDATED` `audit_logs` record inside the same PostgreSQL transaction.
  - Bumps the `analytics:version` cache namespace.
- **Event Moderation (`PATCH /api/v1/admin/events/:id/status`)**:
  - Restricts moderation to `CANCELLED` (preventing admins from publishing events without organizer seat inventory initialization).
  - Updates `events.status`, writes an `ADMIN_EVENT_CANCELLED` `audit_logs` row atomically, and invalidates both `EventCacheCoordinator` (detail/list/popular caches) and `AnalyticsCacheCoordinator`.

---

## 4. Admin Dashboard Frontend (`/admin`)

- Accessible only when `user.role === 'ADMIN'` ([navbar.tsx](../../apps/web/src/components/navbar.tsx) and [page.tsx](../../apps/web/src/app/admin/page.tsx)).
- Provides UTC date presets (`Last 7 days`, `Last 30 days`, custom `From`/`To`, and event filter) driving synchronized TanStack Query requests (`analytics-api.ts` and `admin-api.ts`).
- Displays KPI cards, payment status breakdown, UTC daily booking/revenue trend bars, paginated Event Performance occupancy/revenue table, and tabbed User, Event, Booking, and Audit Log views.
