# ADR-005: Idempotency & Payment Failure Recovery

- **Status**: Accepted
- **Date**: 2026-12-10

## Context
In real-world booking and payment flows, clients retry timed-out HTTP requests, payment providers deliver duplicate or out-of-order webhooks, and a customer might complete payment right as their 10-minute seat hold expires.

## Decision
1. **API Request Idempotency (`idempotency_keys`)**:
   - Mutating booking/payment endpoints accept an `Idempotency-Key` header scoped to `(user_id, key, request_path)` along with a hash of the request payload.
   - Replaying the same key with the same payload returns the persisted response; reusing a key with a *different* payload returns `422/409` error.
2. **Webhook Signature Verification & Deduplication (`webhook_events`)**:
   - Verify HMAC/provider signatures against the raw request body before parsing.
   - Insert `(provider, provider_event_id)` into `webhook_events` (unique constraint) inside the processing transaction so duplicate webhooks are safely ignored.
3. **Failure & Late-Payment Recovery**:
   - **Failed Payment**: Payment moves to `FAILED`; booking remains `PENDING_PAYMENT` until retry succeeds or TTL expires (then `EXPIRED` releases seats `HELD -> AVAILABLE`).
   - **Late Payment Success After Hold Expiry**: Never blindly overwrite a seat that another user has since held or booked. If the hold expired:
     - First check inside a transaction if the original seats are still `AVAILABLE` (and unclaimed) — if so, re-acquire and confirm cleanly.
     - Otherwise, mark the conflict, keep the seat with the new owner, trigger an **auditable automatic refund** via the payment adapter, and emit a `PAYMENT_REFUNDED_LATE_EXPIRY` notification.

## Alternatives Considered
1. **Trusting Frontend Payment Redirects**: Easily spoofed and breaks if the user closes the tab before redirect completes.
2. **Allowing Late Payments to Force-Confirm Seats**: Causes double booking if another customer already purchased the released seat.

## Trade-offs & Consequences
- **Pros**: Safe against network retries, double-clicks, duplicate webhooks, and race conditions at hold expiration boundaries.
- **Cons**: Requires careful cleanup of expired `idempotency_keys` and explicit refund-state tracking/reconciliation, which is well worth the correctness guarantee.
