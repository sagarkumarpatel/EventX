# EventX — Authentication & Refresh Rotation Flow

## 1. Registration, Login & Protected API Access

```mermaid
sequenceDiagram
    autonumber
    actor User as Customer / Organizer
    participant Web as Next.js (apps/web)
    participant API as Express API (apps/api)
    participant Redis as Redis 7 (Rate Limit)
    participant DB as PostgreSQL 16

    User->>Web: Submit login or register form
    Web->>API: POST /api/v1/auth/login (or /register)
    API->>Redis: Lua INCR + PEXPIRE (fail-open if down)
    alt Rate limit exceeded
        Redis-->>API: count > max
        API-->>Web: 429 RATE_LIMIT_EXCEEDED
    else Allowed
        API->>DB: Verify bcrypt hash (or create user + refresh_tokens row)
        DB-->>API: User + new family_id row (SHA-256 token_hash)
        API-->>Web: 200/201 + JWT accessToken + Set-Cookie (HttpOnly, SameSite=Lax, path=/api/v1/auth)
        Web->>Web: Store accessToken in memory only
        Web->>API: GET /api/v1/users/me (Authorization: Bearer accessToken)
        API->>API: Verify HS256 JWT + Zod claims
        API->>DB: SELECT safe user projection
        API-->>Web: 200 UserProfile
    end
```

---

## 2. Single-Flight Refresh Rotation & Reuse Detection

```mermaid
sequenceDiagram
    autonumber
    participant Web as Next.js Client (apps/web)
    participant API as Express API (apps/api)
    participant DB as PostgreSQL 16 (refresh_tokens)

    Note over Web: Multiple concurrent queries receive 401
    Web->>Web: Deduplicate via refreshAccessTokenSingleFlight()
    Web->>API: POST /api/v1/auth/refresh (with HttpOnly cookie)
    API->>DB: BEGIN + SELECT ... FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE

    alt Token is active (revoked_at IS NULL and expires_at > NOW)
        API->>DB: INSERT new child token (same family_id)
        API->>DB: UPDATE old token SET revoked_at = NOW, replaced_by_id = new_id
        API->>DB: COMMIT
        API-->>Web: 200 new accessToken + Set-Cookie (new refresh token)
        Web->>API: Retry original requests with new Bearer token
    else Token already revoked (REUSE DETECTED)
        API->>DB: UPDATE refresh_tokens SET revoked_at = NOW WHERE family_id = $1 AND revoked_at IS NULL
        API->>DB: COMMIT
        API-->>Web: 401 UNAUTHORIZED + Clear-Cookie
        Web->>Web: Clear in-memory token and redirect to /login
    end
```

---

## 3. Logout Flow

```mermaid
sequenceDiagram
    actor User
    participant Web as Next.js (apps/web)
    participant API as Express API (apps/api)
    participant DB as PostgreSQL 16

    User->>Web: Click Sign out
    Web->>API: POST /api/v1/auth/logout (with HttpOnly cookie)
    API->>DB: UPDATE refresh_tokens SET revoked_at = NOW WHERE token_hash = $1
    API-->>Web: 200 loggedOut=true + Clear-Cookie
    Web->>Web: Clear in-memory accessToken + queryClient.clear()
```
