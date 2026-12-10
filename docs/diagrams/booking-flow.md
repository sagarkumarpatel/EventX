# EventX — Booking & Reservation Expiry Flows

## 1. Atomic Seat Reservation Flow (`POST /api/v1/bookings`)

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant Web as Next.js (apps/web)
    participant API as Express API (apps/api)
    participant DB as PostgreSQL 16
    participant Redis as Redis 7

    Customer->>Web: Select AVAILABLE seats & click Reserve
    Web->>API: POST /api/v1/bookings (Idempotency-Key + { eventId, seatIds })
    API->>API: Deduplicate & sort seatIds + compute SHA-256 requestHash

    API->>DB: BEGIN
    API->>DB: SELECT pg_advisory_xact_lock(hashtext(userId:path:key))
    API->>DB: SELECT * FROM idempotency_keys WHERE (user_id, key, request_path)

    alt Matching key & payload already recorded
        DB-->>API: Stored BookingDto + status 201
        API->>DB: COMMIT
        API-->>Web: 201 + X-Idempotent-Replay: true
    else Matching key with DIFFERENT payload
        API->>DB: ROLLBACK
        API-->>Web: 409 CONFLICT
    else New Idempotency-Key
        API->>DB: Verify event PUBLISHED & startsAt > NOW()
        API->>DB: SELECT id, status, price_minor FROM event_seats WHERE id = ANY($sorted) ORDER BY id ASC FOR UPDATE

        alt Any seat unavailable or blocked/held/booked
            API->>DB: ROLLBACK (entire multi-seat hold aborted)
            API-->>Web: 409 CONFLICT
        else All seats AVAILABLE
            API->>DB: Compute SUM(price_minor) server-side
            API->>DB: INSERT bookings (PENDING_PAYMENT, expires_at = NOW + TTL) + booking_items
            API->>DB: UPDATE event_seats SET status=HELD, held_by_booking_id=booking.id, version=version+1
            API->>DB: INSERT idempotency_keys (responseStatus=201, responseBody)
            API->>DB: COMMIT
            API-)Redis: SET hold:booking:<id> EX <ttl> (best-effort, fail-open)
            API-->>Web: 201 Created (BookingDto)
            Web-->>Customer: Redirect to /bookings/[id] with live countdown
        end
    end
```

---

## 2. Stale-Safe Reservation Expiry Cleanup Flow

```mermaid
sequenceDiagram
    autonumber
    participant Worker as BookingExpiryWorker (apps/api)
    participant DB as PostgreSQL 16
    participant Redis as Redis 7

    loop Every HOLD_EXPIRY_SWEEP_INTERVAL_MS (guarded against overlap)
        Worker->>DB: BEGIN
        Worker->>DB: SELECT id FROM bookings WHERE status = 'PENDING_PAYMENT' AND expires_at <= NOW() ORDER BY expires_at ASC LIMIT 50 FOR UPDATE SKIP LOCKED

        alt No expired rows (or locked by concurrent worker / payment)
            Worker->>DB: COMMIT (0 rows)
        else Batch of expired PENDING_PAYMENT IDs claimed
            Worker->>DB: SELECT id FROM event_seats WHERE held_by_booking_id = ANY($staleIds) AND status = 'HELD' ORDER BY id ASC FOR UPDATE
            Worker->>DB: UPDATE event_seats SET status=AVAILABLE, held_by_booking_id=NULL, hold_expires_at=NULL, version=version+1
            Worker->>DB: UPDATE bookings SET status=EXPIRED WHERE id = ANY($staleIds) AND status=PENDING_PAYMENT
            Worker->>DB: COMMIT
            Worker-)Redis: DEL hold:booking:<id>... (best-effort)
        end
    end
```
