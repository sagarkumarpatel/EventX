# Nginx Reverse Proxy & Load Balancing

EventX maintains two Nginx configurations to separate API-only horizontal scaling benchmarks from full-stack production edge routing:

- [`nginx.conf`](./nginx.conf): Used by `docker-compose.scale.yml` (Phase 9/11) to load-balance all traffic across `api-1:4000` and `api-2:4000` with keepalive connections and `/nginx-health`.
- [`nginx.prod.conf`](./nginx.prod.conf): Used by `docker-compose.prod.yml` (Phase 12) as the unified edge reverse proxy:
  - `/api/`, `/health`, `/ready` -> `eventx_api` (`api-1:4000`, `api-2:4000`)
  - `/_next/static/` & `/` -> `eventx_web` (`web:3000`), with immutable asset caching
  - `/metrics` & `/api/v1/metrics` -> blocked (`403`) at the public edge while Prometheus scrapes API replicas directly over the internal Docker network
  - Gzip compression, `server_tokens off`, and security response headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`)
