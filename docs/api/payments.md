# EventX — Payments, Webhooks & Refund API Reference (v1)

Base URL: `/api/v1`

EventX integrates payments behind the hexagonal `PaymentProviderAdapter` interface (`apps/api/src/modules/payments/payment-provider.interface.ts`), defaulting to an HMAC-SHA256 signed Sandbox Gateway (`PAYMENT_PROVIDER=sandbox`).

Monetary amounts across all payment endpoints use integer minor currency units (`amountMinor`, `refundedMinor`) derived strictly from PostgreSQL (`bookings.total_minor`), never from frontend parameters.

---

## Payment State Machine (`payments.status`)

```
[created] ──▶ PENDING ──(provider order)──▶ PROCESSING ──(payment.succeeded)──▶ SUCCEEDED ──(refund)──▶ REFUNDED
                                                 │                                                         ▲
                                                 ├──(payment.failed)───────▶ FAILED (booking retryable)    │
                                                 └──(late expiry conflict)──▶ SUCCEEDED ──(auto-refund)────┘
```

---

## Customer & Admin Payment Endpoints (`/api/v1/payments`)

All routes under `/api/v1/payments` require a valid `Bearer` access token (`authenticate` middleware).

### `POST /api/v1/payments/orders`

Initiates a payment order for an active `PENDING_PAYMENT` booking.

- **Headers**:
  - `Authorization: Bearer <accessToken>` (required)
  - `Idempotency-Key: <string>` (`8..128` chars, required)
- **Request Body**: `{ "bookingId": "uuid" }`
- **Two-Phase Lock-Free Execution**:
  1. **Short ACID Tx 1**: Acquires `pg_advisory_xact_lock`, checks `idempotency_keys` (`X-Idempotent-Replay: true` on match, `409 CONFLICT` on mismatch), locks `bookings FOR UPDATE`, validates owner/admin + `PENDING_PAYMENT` + `expires_at > NOW()`, blocks duplicate active (`PENDING`/`PROCESSING`/`SUCCEEDED`) attempts, increments `attemptNumber`, and inserts a `PENDING` payment row.
  2. **Provider I/O (no DB lock held)**: Calls `adapter.createOrder(...)`. If the gateway errors, marks the attempt `FAILED` cleanly so the booking never locks up.
  3. **Short ACID Tx 2**: Updates payment to `PROCESSING` with `providerOrderId`, `providerPaymentId`, and `checkoutUrl`, and commits `idempotency_keys`.
- **Responses**: `201 Created` (`PaymentDto`), `400`, `401`, `403`, `404`, `409`

---

### `GET /api/v1/payments`

Lists paginated payments owned by the current customer (or all payments filtered optionally by `bookingId` / `status` for `ADMIN`).

- **Query Params**: `status?`, `bookingId?`, `page` (`1`), `limit` (`1..50`, default `20`)
- **Responses**: `200 OK` (`PaymentDto[]` with `PaginationMeta`)

---

### `GET /api/v1/payments/:id`

Returns payment details and associated booking summary for the owning customer or `ADMIN`.

- **Responses**: `200 OK` (`PaymentDto`), `400`, `401`, `403`, `404`

---

### `GET /api/v1/payments/:id/verify`

Performs server-side verification directly against `PaymentProviderAdapter.verifyPaymentWithProvider` (never trusting browser redirect params).

- Synchronizes `FAILED` outcomes cleanly to PostgreSQL.
- If the provider confirms `SUCCEEDED` for a `PENDING`/`PROCESSING` record, routes through the same idempotent atomic settlement path (`CONFIRMED` / `LATE_PAYMENT_RECOVERED` / `LATE_PAYMENT_AUTO_REFUNDED`).
- **Responses**: `200 OK` (`{ payment, providerStatus, synchronized }`)

---

### `POST /api/v1/payments/:id/refund`

Processes an auditable refund for a `SUCCEEDED` payment.

- **Request Body**: `{ "reason": "string (3..500 chars)" }`
- **Rules & Atomicity**:
  - Allowed for owning customer (before `event.startsAt`) or `ADMIN`.
  - Rejects non-`SUCCEEDED` or already-`REFUNDED` payments (`409 CONFLICT`).
  - Calls `adapter.refundPayment(...)` outside DB locks, then atomically updates `Payment` (`REFUNDED`), transitions `Booking` (`CONFIRMED -> CANCELLED`), releases `BOOKED -> AVAILABLE` seats (`ORDER BY id ASC FOR UPDATE`), clears Redis hold key, and writes `AuditLog` (`PAYMENT_REFUNDED`).
- **Responses**: `200 OK` (`PaymentDto`), `400`, `401`, `403`, `404`, `409`

---

### `POST /api/v1/payments/:id/sandbox-complete` (Non-Production Sandbox Only)

Available **only** when `NODE_ENV !== 'production'` and `PAYMENT_PROVIDER=sandbox` (`403 FORBIDDEN` in production). Allows the browser checkout UI to simulate `SUCCEEDED` or `FAILED` settlements by having the server sign a real HMAC-SHA256 payload and invoke the webhook handler—keeping `PAYMENT_WEBHOOK_SECRET` strictly off the frontend.

---

## Payment Webhook Endpoint (`/api/v1/webhooks/payments`)

### `POST /api/v1/webhooks/payments`

Ingests asynchronous gateway settlement events authenticated via raw-body HMAC signature.

- **Security & Deduplication**:
  - Uses `express.json({ verify })` to preserve exact `req.rawBody` wire bytes.
  - Verifies `X-Payment-Signature: t=<unix>,v1=<hmac_sha256>` with `crypto.timingSafeEqual` and timestamp tolerance (`PAYMENT_WEBHOOK_TOLERANCE_SECONDS`) **before** touching PostgreSQL (`401 UNAUTHORIZED` on failure).
  - Validates `amountMinor` and `currency` strictly match the database `Payment` row (`400 BAD_REQUEST` on mismatch).
  - Inserts `(provider, provider_event_id)` into `webhook_events` inside the settlement ACID transaction (`P2002` duplicate returns `200` `{ deduplicated: true, outcome: "DUPLICATE_IGNORED" }`).
- **Explicit Late-Payment Recovery & Auto-Refund Policy**:
  - When `payment.succeeded` arrives for an already-`EXPIRED` booking:
    1. Locks the original booking seats (`ORDER BY es.id ASC FOR UPDATE OF es`).
    2. If **all** original seats are still `AVAILABLE` (`held_by_booking_id IS NULL`): re-acquires them (`AVAILABLE -> BOOKED`), confirms booking (`EXPIRED -> CONFIRMED`), and records `AuditLog` (`LATE_PAYMENT_RECOVERED`).
    3. If **any** seat was already held/booked/blocked elsewhere (or booking was `CANCELLED`): marks `Payment = SUCCEEDED`, immediately invokes `adapter.refundPayment(...)`, sets `Payment = REFUNDED`, and writes `AuditLog` (`LATE_PAYMENT_AUTO_REFUNDED`)—guaranteeing zero double bookings.
