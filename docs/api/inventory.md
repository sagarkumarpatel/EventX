# EventX — Seat Inventory & Pricing API Reference (v1)

Base URL: `/api/v1`

All responses follow the standard API envelope (`success`, `data`, optional `meta`, `requestId`) or (`success: false`, `error`, `requestId`).

Monetary amounts across all endpoints are integer minor currency units (`priceMinor`, e.g., `7500` with `currency: "USD"` represents `$75.00`). Floating-point numbers are never accepted or returned for money.

---

## Seat Inventory State Machine (`event_seats.status`)

Each published event owns an isolated set of `event_seats` rows mapped `1:1` to the linked venue's physical `venue_seats` (`UNIQUE (event_id, venue_seat_id)`).

| State | Meaning | Interactive for Customer? | Organizer Manual Toggle? |
| :--- | :--- | :--- | :--- |
| `AVAILABLE` | Open for selection / booking | Yes | Can transition `AVAILABLE -> BLOCKED` |
| `BLOCKED` | Held back by organizer (VIP/VIP ops/maintenance) | No | Can transition `BLOCKED -> AVAILABLE` |
| `HELD` | Temporarily locked during checkout (Phase 5) | No | Immutable (`409 CONFLICT`) |
| `BOOKED` | Confirmed ticket ownership (Phase 5–6) | No | Immutable (`409 CONFLICT`) |

---

## Visibility & Access Control Rules

- **`PUBLISHED` events**: `GET /pricing` and `GET /seats` are publicly accessible (anonymous or authenticated).
- **`DRAFT` or `CANCELLED` events**: Protected via `optionalAuthenticate` middleware. Accessible only to the owning `ORGANIZER` or an `ADMIN`; unauthenticated users or other organizers receive `404 NOT_FOUND` so unreleased event inventory is never leaked.

---

## Endpoints

### `GET /api/v1/events/:eventId/pricing`

Lists configured category pricing tiers for an event, ordered alphabetically by `seatCategory`.

- **Path Params**: `eventId` (UUID)
- **Auth**: Optional (`Bearer` access token required when viewing non-published events)
- **Responses**:
  - `200 OK`: `EventPricingTierDto[]`
  - `400 BAD_REQUEST`: Invalid `eventId` UUID
  - `404 NOT_FOUND`: Event missing or non-published without owner/admin authorization

---

### `PUT /api/v1/events/:eventId/pricing`

Replaces all pricing tiers for a `DRAFT` event atomically inside a Prisma transaction.

- **Auth / RBAC**: `Bearer` token + `ORGANIZER` (event owner only) or `ADMIN`
- **Request Body**:
  ```json
  {
    "tiers": [
      { "seatCategory": "VIP", "priceMinor": 15000, "currency": "USD" },
      { "seatCategory": "STANDARD", "priceMinor": 7500, "currency": "USD" }
    ]
  }
  ```
- **Validation & Business Rules**:
  - `tiers`: `1..50` entries.
  - `seatCategory`: trimmed string (`1..60` chars), case-insensitively unique per request (`409 CONFLICT` on duplicates).
  - `priceMinor`: positive integer (`1..100_000_000`).
  - `currency`: 3-letter uppercase ISO-4217 code (`^[A-Z]{3}$`).
  - Only permitted while event status is `DRAFT` (`400 BAD_REQUEST` if `PUBLISHED` or `CANCELLED`).
- **Responses**:
  - `200 OK`: `EventPricingTierDto[]`
  - `400 BAD_REQUEST` | `401 UNAUTHORIZED` | `403 FORBIDDEN` | `404 NOT_FOUND` | `409 CONFLICT`

---

### `POST /api/v1/events/:id/publish` (Inventory Initialization)

Transitions `DRAFT -> PUBLISHED` inside a single PostgreSQL transaction using `SELECT ... FOR UPDATE` on the `events` row and atomically initializes `event_seats` for every physical seat in the event's venue.

- **Optional Request Body**:
  - Empty body: uses previously saved `event_pricing_tiers`.
  - Inline tiers: `{ "tiers": [{ "seatCategory": "...", "priceMinor": ..., "currency": "..." }] }` (replaces tiers before initializing inventory).
  - Default pricing fallback: `{ "defaultPriceMinor": 6000, "currency": "USD" }` (materializes `event_pricing_tiers` for venue categories if none exist).
- **Failure Guards**:
  - Rejects (`400 BAD_REQUEST`) if any venue seat category lacks a pricing tier and no fallback pricing was provided.
  - Rejects (`400 BAD_REQUEST`) if a concurrent publish already transitioned the event out of `DRAFT`.
  - Enforces `UNIQUE (event_id, venue_seat_id)` at PostgreSQL level (`409 CONFLICT` on duplicate initialization attempt).

---

### `GET /api/v1/events/:eventId/seats`

Returns per-event seat inventory, active pricing tiers, and an event-wide status summary.

- **Path Params**: `eventId` (UUID)
- **Query Params**:
  - `status?`: Filter returned `seats` list by `AVAILABLE | HELD | BOOKED | BLOCKED`
  - `section?`: Case-insensitive exact filter on `venue_seats.section`
- **Auth**: Optional (owner/admin required for `DRAFT` or `CANCELLED` events)
- **Response (`200 OK`)**: `EventSeatsAvailabilityResponseDto`
  ```json
  {
    "success": true,
    "data": {
      "eventId": "uuid",
      "summary": {
        "total": 3,
        "available": 2,
        "held": 0,
        "booked": 0,
        "blocked": 1
      },
      "pricingTiers": [...],
      "seats": [
        {
          "id": "uuid",
          "eventId": "uuid",
          "venueSeatId": "uuid",
          "section": "Front",
          "rowLabel": "A",
          "seatNumber": "1",
          "seatCategory": "VIP",
          "status": "AVAILABLE",
          "priceMinor": 15000,
          "currency": "USD",
          "holdExpiresAt": null,
          "updatedAt": "2026-12-10T00:00:00.000Z"
        }
      ]
    },
    "requestId": "uuid"
  }
  ```
- **Note**: `summary` counts (`total`, `available`, `held`, `booked`, `blocked`) always reflect the **entire event**, even when `status` or `section` query filters narrow the `seats` array.

---

### `PATCH /api/v1/events/:eventId/seats/status`

Atomically blocks or unblocks one or more seats (`AVAILABLE <-> BLOCKED`) on a **`PUBLISHED`** event.

- **Auth / RBAC**: `Bearer` token + `ORGANIZER` (event owner only) or `ADMIN`
- **Request Body**:
  ```json
  {
    "seatIds": ["uuid-1", "uuid-2"],
    "status": "BLOCKED"
  }
  ```
  - `seatIds`: `1..500` valid UUIDs (deduplicated server-side).
  - `status`: `"AVAILABLE"` or `"BLOCKED"`.
- **Concurrency & Safety Behavior**:
  - Locks matching `event_seats` rows in deterministic UUID order (`ORDER BY id ASC FOR UPDATE`) to avoid deadlocks across concurrent requests.
  - Verifies every requested `seatId` belongs to `eventId` (`404 NOT_FOUND` if any are missing).
  - Rejects (`409 CONFLICT`) if **any** locked seat is currently `HELD` or `BOOKED`.
  - Atomically updates `status` and increments `version` (`version = version + 1`).
- **Responses**: `200 OK` (`EventSeatDto[]`), `400 BAD_REQUEST`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`.
