# EventX — Auth & Users API Reference (v1)

Base URL: `/api/v1`

All responses follow the standard envelope:
- **Success**: `{ "success": true, "data": ..., "meta"?: PaginationMeta, "requestId": "..." }`
- **Error**: `{ "success": false, "error": { "code": "...", "message": "...", "details"?: [...] }, "requestId": "..." }`

---

## Authentication Endpoints (`/api/v1/auth`)

### `POST /api/v1/auth/register`
Creates a new `CUSTOMER` account, sets an `HttpOnly` refresh cookie scoped to `/api/v1/auth`, and returns a short-lived JWT access token.
- **Rate Limited**: Yes (`rl:auth:`, `30` requests / `15m` by default).
- **Request Body**:
  - `email`: string (trimmed, lowercased, valid email, max 255)
  - `fullName`: string (`2..150` chars)
  - `password`: string (`8..128` chars, must contain lowercase, uppercase, and digit)
- **Responses**:
  - `201 Created`: `AuthSessionDto` (`{ user, accessToken, expiresIn }`) + `Set-Cookie: eventx_refresh_token=...`
  - `400 BAD_REQUEST`: Validation failure with field details
  - `409 CONFLICT`: Account with email already exists
  - `429 RATE_LIMIT_EXCEEDED`: Too many auth requests

### `POST /api/v1/auth/login`
Authenticates an active user using constant-work bcrypt verification, issues a new refresh token family in `refresh_tokens`, and returns a JWT access token.
- **Rate Limited**: Yes.
- **Request Body**: `{ "email": "...", "password": "..." }`
- **Responses**:
  - `200 OK`: `AuthSessionDto` + `Set-Cookie: eventx_refresh_token=...`
  - `400 BAD_REQUEST`: Validation failure
  - `401 UNAUTHORIZED`: `Invalid email or password` (generic to prevent user enumeration)
  - `429 RATE_LIMIT_EXCEEDED`

### `POST /api/v1/auth/refresh`
Rotates the refresh token atomically inside a PostgreSQL row-locked (`FOR UPDATE`) transaction. Replaying an already-revoked token revokes the entire `family_id`.
- **Rate Limited**: Yes.
- **Cookie Required**: `eventx_refresh_token` (`HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth`)
- **Responses**:
  - `200 OK`: `RefreshTokenResponseDto` (`{ accessToken, expiresIn }`) + rotated `Set-Cookie`
  - `401 UNAUTHORIZED`: Missing, expired, invalid, or reused token (clears cookie)

### `POST /api/v1/auth/logout`
Revokes the active refresh token (idempotent) and clears the `eventx_refresh_token` cookie.
- **Responses**:
  - `200 OK`: `{ "loggedOut": true }`

---

## Users & RBAC Endpoints (`/api/v1/users`)

All `/users/*` routes require `Authorization: Bearer <accessToken>`.

### `GET /api/v1/users/me`
Returns the authenticated user's safe profile (`UserProfile`, never `passwordHash`).
- **Roles**: Any authenticated user (`CUSTOMER`, `ORGANIZER`, `ADMIN`).
- **Responses**: `200 OK`, `401 UNAUTHORIZED`, `404 NOT_FOUND`.

### `PATCH /api/v1/users/me`
Updates display name (`fullName`) and/or password (`currentPassword` + `newPassword`, requiring verified `currentPassword`).
- **Roles**: Any authenticated user.
- **Responses**: `200 OK` (`UserProfile`), `400 BAD_REQUEST`, `401 UNAUTHORIZED`.

### `GET /api/v1/users`
Returns paginated platform users ordered by `createdAt DESC`.
- **Roles**: `ADMIN` only (`403 FORBIDDEN` for `CUSTOMER` and `ORGANIZER`).
- **Query Params**: `page` (default `1`), `limit` (default `20`, max `100`).
- **Responses**: `200 OK` (`UserProfile[]` with `PaginationMeta`), `401 UNAUTHORIZED`, `403 FORBIDDEN`.
