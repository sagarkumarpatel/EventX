# EventX — Payment Settlement, Retry & Late-Recovery Flows

## 1. Payment Order Initiation & Signed Webhook Confirmation

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant Web as Next.js (apps/web)
    participant API as Express API (apps/api)
    participant Gateway as PaymentProviderAdapter (Sandbox/Stripe)
    participant DB as PostgreSQL 16

    Customer->>Web: Click Proceed to Pay
    Web->>API: POST /api/v1/payments/orders (Idempotency-Key + { bookingId })
    API->>DB: BEGIN Tx1: advisory lock + idempotency check + lock booking FOR UPDATE
    API->>DB: Insert Payment (PENDING, amountMinor = booking.totalMinor) & COMMIT Tx1

    API->>Gateway: createOrder(bookingId, amountMinor, currency)
    Gateway-->>API: { providerOrderId, providerPaymentId, checkoutUrl }

    API->>DB: BEGIN Tx2: Update Payment PROCESSING + save idempotency_keys & COMMIT Tx2
    API-->>Web: 201 PaymentDto

    Note over Gateway,API: Asynchronous signed webhook delivery
    Gateway->>API: POST /api/v1/webhooks/payments (rawBody + X-Payment-Signature)
    API->>API: Verify HMAC-SHA256(t.rawBody) & timestamp tolerance
    API->>DB: BEGIN: INSERT webhook_events (UNIQUE provider, provider_event_id)

    alt Duplicate webhook delivery (P2002)
        API-->>Gateway: 200 { deduplicated: true, outcome: DUPLICATE_IGNORED }
    else payment.failed
        API->>DB: Update Payment=FAILED (Booking stays PENDING_PAYMENT for retry) & COMMIT
        API-->>Gateway: 200 { outcome: FAILED }
    else payment.succeeded & booking PENDING_PAYMENT
        API->>DB: Lock event_seats ORDER BY id ASC FOR UPDATE -> BOOKED + Booking=CONFIRMED + Payment=SUCCEEDED
        API->>DB: COMMIT
        API-->>Gateway: 200 { outcome: CONFIRMED }
    end
```

---

## 2. Late Payment Success After Reservation Expiry (Recovery vs. Auto-Refund)

```mermaid
sequenceDiagram
    autonumber
    participant Gateway as PaymentProviderAdapter
    participant API as Express API (apps/api)
    participant DB as PostgreSQL 16

    Gateway->>API: POST /api/v1/webhooks/payments (payment.succeeded after hold expired)
    API->>API: Verify HMAC signature & parse payload
    API->>DB: BEGIN: Insert webhook_events + lock Payment, Booking (status=EXPIRED), & BookingItem seats FOR UPDATE

    alt Original seats are still AVAILABLE and unclaimed
        API->>DB: Transition seats AVAILABLE -> BOOKED (heldByBookingId = booking.id)
        API->>DB: Transition Booking EXPIRED -> CONFIRMED + Payment SUCCEEDED
        API->>DB: INSERT audit_logs (LATE_PAYMENT_RECOVERED) & COMMIT
        API-->>Gateway: 200 { outcome: LATE_PAYMENT_RECOVERED }
    else At least one seat is now HELD/BOOKED/BLOCKED by another user
        API->>DB: Leave seats untouched; record Payment SUCCEEDED + webhook PROCESSED & COMMIT
        API->>Gateway: refundPayment(providerPaymentId, amountMinor)
        Gateway-->>API: { providerRefundId, refundedMinor }
        API->>DB: BEGIN: Update Payment -> REFUNDED + INSERT audit_logs (LATE_PAYMENT_AUTO_REFUNDED) & COMMIT
        API-->>Gateway: 200 { outcome: LATE_PAYMENT_AUTO_REFUNDED }
    end
```
