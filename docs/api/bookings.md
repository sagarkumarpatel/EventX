# EventX — Bookings & Reservations API Reference (v1)

Base URL: `/api/v1`

All booking routes require a valid `Bearer` access token (`authenticate` middleware). All monetary totals (`totalMinor`, `unitPriceMinor`) are integer minor currency units calculated exclusively on the backend.

---

## Booking Lifecycle & Seat State Coupling

```
Booking:  [created] ──▶ PENDING_PAYMENT ──(cancel)──────────────▶ CANCELLED (seats HELD -> AVAILABLE)
                              │
                              ├──(expiry sweep: expiresAt <= NOW)─▶ EXPIRED   (seats HELD -> AVAILABLE)
                              └──(payment verified - Phase 6)─────▶ CONFIRMED (seats HELD -> BOOKED)
```

- A `PENDING_PAYMENT` hold locks every selected `event_seat` (`status = HELD`, `held_by_booking_id = booking.id`, `hold_expires_at = expiresAt`) inside a single PostgreSQL ACID transaction for `RESERVATION_HOLD_TTL_SECONDS` (default `600` seconds).
- If any seat in a multi-seat request is unavailable, the entire transaction rolls back cleanly.

---

## Endpoints

### `POST /api/v1/bookings`

Atomically holds `1..10` `AVAILABLE` seats for a published event and creates a `PENDING_PAYMENT` booking.

- **Headers**:
  - `Authorization: Bearer <accessToken>` (required)
  - `Idempotency-Key: <string>` (required, `8..128` chars)
- **Request Body**:
  ```json
  {
    "eventId": "uuid",
    "seatIds": ["uuid-1", "uuid-2"]
  }
  ```
- **Concurrency & Safety Guarantees**:
  1. Deduplicates and sorts `seatIds` ascending; computes SHA-256 `requestHash`.
  2. Acquires `pg_advisory_xact_lock(hashtext(userId + path + Idempotency-Key))` so simultaneous parallel retries serialize cleanly.
  3. Checks `idempotency_keys (user_id, key, request_path)`:
     - Matching `requestHash` (within 24h TTL): replays exact stored `201` response with header `X-Idempotent-Replay: true`.
     - Mismatched `requestHash`: rejects with `409 CONFLICT`.
  4. Validates event is `PUBLISHED` and `startsAt > NOW()`.
  5. Locks requested `event_seats` rows in ascending UUID order (`ORDER BY id ASC FOR UPDATE`) to prevent circular deadlocks.
  6. Re-verifies every seat exists, belongs to `eventId`, shares currency, and is `AVAILABLE` (`409 CONFLICT` otherwise).
  7. Sums `price_minor` server-side, creates `Booking` + `BookingItem` rows, updates `event_seats` to `HELD`, and records `idempotency_keys`.
  8. Best-effort writes Redis TTL key `hold:booking:<id>` (`fail-open` if Redis is unavailable).
- **Responses**:
  - `201 Created`: `BookingDto`
  - `400 BAD_REQUEST` (missing/invalid header, invalid UUIDs, `> 10` seats, unpublished/started event)
  - `401 UNAUTHORIZED`
  - `404 NOT_FOUND` (missing event or non-existent seat ID)
  - `409 CONFLICT` (seat already held/booked/blocked or `Idempotency-Key` payload mismatch)

---

### `GET /api/v1/bookings`

Returns paginated bookings owned by the authenticated user, ordered newest first (`createdAt DESC`).

- **Query Params**:
  - `status?`: `PENDING_PAYMENT | CONFIRMED | CANCELLED | EXPIRED`
  - `page`: integer `>= 1` (default `1`)
  - `limit`: integer `1..50` (default `20`)
- **Responses**: `200 OK` (`BookingDto[]` with `PaginationMeta`)

---

### `GET /api/v1/bookings/:id`

Returns full booking details, event/venue summary, reserved seat items, and `expiresAt`.

- **Authorization**: Owning customer or `ADMIN` (`403 FORBIDDEN` otherwise).
- **Responses**: `200 OK` (`BookingDto`), `400`, `401`, `403`, `404`

---

### `POST /api/v1/bookings/:id/cancel`

Cancels an active `PENDING_PAYMENT` reservation and immediately returns its held seats (`HELD -> AVAILABLE`).

- **Authorization**: Owning customer or `ADMIN`.
- **Concurrency Behavior**:
  - Locks the `bookings` row (`FOR UPDATE`).
  - Rejects `CONFIRMED` bookings (`400 BAD_REQUEST` — refunds handled in Phase 6) and already `CANCELLED`/`EXPIRED` bookings (`409 CONFLICT`).
  - Locks seats with `held_by_booking_id = booking.id AND status = 'HELD'` (`ORDER BY id ASC FOR UPDATE`), resets `status = AVAILABLE`, `held_by_booking_id = NULL`, `hold_expires_at = NULL`, and increments `version`.
  - Best-effort removes `hold:booking:<id>` from Redis.
- **Responses**: `200 OK` (`BookingDto`), `400`, `401`, `403`, `404`, `409`

---

## Background Reservation Expiration Worker

- Runs periodically in `apps/api/src/server.ts` (`HOLD_EXPIRY_SWEEP_INTERVAL_MS`, default `15000` ms) and drains cleanly on `SIGINT`/`SIGTERM`.
- Claims expired holds using PostgreSQL `FOR UPDATE SKIP LOCKED` (`WHERE status = 'PENDING_PAYMENT' AND expires_at <= NOW() LIMIT 50`) so multiple API instances sweep disjoint batches safely.
- Transitions only `HELD` seats matching those expired `held_by_booking_id`s back to `AVAILABLE`—never modifying `CONFIRMED` bookings or `BOOKED` seats even under stale execution timing.
