# EventX — Security Review & Production Limitations

This document evaluates EventX against the **OWASP API Security Top 10 (2023)** using verified controls in the current codebase, and explicitly documents known operational limitations before deploying to public internet production.

---

## 1. OWASP API Security Top 10 Mapping

| Risk | EventX Controls Implemented | Verified Evidence / Locations |
| :--- | :--- | :--- |
| **API1: Broken Object Level Authorization (BOLA)** | Services scope venue/event mutations to `organizerId` (or `ADMIN`) and restrict booking, payment intent, and refund reads/actions to the owning `userId`. | `apps/api/src/modules/events/event.service.ts`, `bookings/booking.service.ts`, `payments/payment.service.ts` |
| **API2: Broken Authentication** | Passwords hashed with `bcryptjs` (`BCRYPT_ROUNDS=12` prod default); short-lived HS256 JWT access tokens (`15m`); rotating refresh tokens stored **only** as SHA-256 hashes in `refresh_tokens` with token-family reuse revocation (`revokeAllForUser`); Redis-backed rate limits on `/api/v1/auth/*` (`30` req / `15m`). | `apps/api/src/modules/auth/`, `apps/api/src/shared/crypto.ts`, `apps/api/src/middleware/rate-limit.ts` |
| **API3: Broken Object Property Level Authorization** | Zod schemas strictly validate incoming bodies/params/queries; monetary totals (`totalMinor`) are always computed server-side from `event_seats.priceMinor` (frontend prices ignored); user DTO projections strip password hashes. | Module `*.schema.ts`, `booking.service.ts`, `auth.repository.ts` |
| **API4: Unrestricted Resource Consumption** | Redis-backed sliding rate limits on auth and mutating routes; Express JSON payload cap (`1mb`); Nginx `client_max_body_size 2m`; bounded Prisma pool (`DB_CONNECTION_LIMIT=15`) & upstream timeouts. | `apps/api/src/app.ts`, `apps/api/src/infrastructure/prisma.ts`, `infrastructure/nginx/nginx.prod.conf` |
| **API5: Broken Function Level Authorization (BFLA)** | Route-level `authenticate` + `authorizeRole(...)` RBAC guards separate `CUSTOMER`, `ORGANIZER`, and `ADMIN` endpoints (`/api/v1/admin/*`, `/api/v1/analytics/*`). | `apps/api/src/middleware/authenticate.ts`, `admin.routes.ts`, `analytics.routes.ts` |
| **API6: Unrestricted Access to Sensitive Business Flows** | Seat holds require `Idempotency-Key` with request hash checks; `SELECT ... FOR UPDATE` row locking prevents overselling; single-active-charge partial unique constraint prevents duplicate payment orders; webhook replay table `webhook_events` guarantees exactly-once settlement. | `booking.repository.ts`, `payment.repository.ts`, `prisma/migrations/` |
| **API7: Server-Side Request Forgery (SSRF)** | Backend does not fetch arbitrary user-supplied URLs during checkout, event creation, or webhook processing. | Verified across all API modules |
| **API8: Security Misconfiguration** | `helmet()` security headers, `app.disable('x-powered-by')`, production error handler redacting stack traces/DB internals (`NODE_ENV=production`), `server_tokens off`, edge blocking of `/metrics` (`403`) in Nginx, non-root `USER node` + `cap_drop: [ALL]` + `no-new-privileges:true` Docker containers, fail-fast required secrets (`:?`) in `docker-compose.prod.yml`. | `apps/api/src/app.ts`, `middleware/error-handler.ts`, `nginx.prod.conf`, `docker-compose.prod.yml`, `api.Dockerfile`, `web.Dockerfile` |
| **API9: Improper Inventory Management** | All public APIs mounted consistently under `/api/v1/*`, health probes isolated to `/health` and `/ready`, internal telemetry restricted to internal network scraping, endpoint contracts documented in `docs/api/`. | `apps/api/src/app.ts`, `docs/api/README.md` |
| **API10: Unsafe Consumption of APIs** | External payment provider calls wrapped in `CircuitBreaker`, bounded timeouts (`EXTERNAL_CALL_TIMEOUT_MS`), and exponential backoff + jitter; webhooks enforce constant-time HMAC-SHA256 verification and replay timestamp window (`PAYMENT_WEBHOOK_TOLERANCE_SECONDS`). | `apps/api/src/shared/resilience.ts`, `resilient-payment.provider.ts`, `sandbox-payment.provider.ts` |

---

## 2. Explicit Production Limitations & Pre-Launch Checklist

Do **not** deploy EventX to public internet production without closing the following intentional MVP boundaries:

1. **TLS / HTTPS Termination**:
   - [nginx.prod.conf](../../infrastructure/nginx/nginx.prod.conf) listens on HTTP (`:80`) inside Docker Compose. Before exposing publicly, terminate HTTPS/TLS 1.2+ at a cloud Application Load Balancer, Cloudflare edge, or host-level TLS reverse proxy (Certbot/Traefik) forwarding `X-Forwarded-Proto https`, and set HSTS headers cleanly at the TLS edge.
2. **Cookie `Secure` & Origin Configuration**:
   - Set `CORS_ORIGIN` and build `web.Dockerfile` with `NEXT_PUBLIC_API_URL` pointing to your canonical `https://` origin.
   - Ensure Express runs with `NODE_ENV=production` and `TRUST_PROXY` matching your proxy hop count so `HttpOnly; Secure; SameSite` refresh cookies and client IP rate limiting work accurately.
3. **Payment Gateway & Email Providers**:
   - Default `PAYMENT_PROVIDER=sandbox` simulates payment settlement via `/sandbox/complete` (automatically blocked when `NODE_ENV=production`, while real payments require wiring a live `PaymentProviderAdapter` implementation such as Stripe).
   - Default `LogEmailSender` logs notifications instead of dispatching SMTP/SES emails; swap in a production `EmailSender` adapter before customer launch.
4. **Database & Broker High Availability**:
   - [docker-compose.prod.yml](../../docker-compose.prod.yml) runs single-node `postgres`, `redis`, and `rabbitmq` containers on one host. True node-failure HA requires managed multi-AZ services (Amazon RDS / Cloud SQL, ElastiCache / Memorystore, Amazon MQ / CloudAMQP) paired with automated encrypted snapshots.
5. **Prometheus / Grafana Network Access**:
   - In `docker-compose.prod.yml`, Prometheus (`:9090`) and Grafana (`:3001`) are bound strictly to `127.0.0.1` so they are accessible only via SSH port-forwarding or VPN, never public `0.0.0.0`. Keep them private behind your VPN/bastion in cloud environments.
