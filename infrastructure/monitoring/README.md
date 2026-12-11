# Monitoring & Observability (Prometheus & Grafana)

EventX exposes Prometheus-compatible metrics on `GET /metrics` (and `/api/v1/metrics`) from every `apps/api` replica and bundles auto-provisioned Prometheus and Grafana configurations for production stacks (`docker-compose.prod.yml`).

## Files

- [`prometheus.yml`](./prometheus.yml): Scrapes `api-1:4000` and `api-2:4000` at `/metrics` every `10s`.
- [`grafana/provisioning/datasources/prometheus.yml`](./grafana/provisioning/datasources/prometheus.yml): Auto-configures the internal Prometheus datasource.
- [`grafana/provisioning/dashboards/dashboards.yml`](./grafana/provisioning/dashboards/dashboards.yml): Provisions JSON dashboards under `/etc/grafana/provisioning/dashboards`.
- [`grafana/dashboards/eventx-overview.json`](./grafana/dashboards/eventx-overview.json): Pre-built EventX dashboard tracking RPS per replica, p95 latency per route, 5xx errors, Redis cache hit ratio, payment circuit breaker state, and Node.js heap usage.

## Exported Metrics

- `eventx_http_requests_total{method,route,status_code,instance_id}`
- `eventx_http_request_duration_seconds_bucket{method,route,status_code,instance_id}`
- `eventx_cache_hits_total{instance_id}`, `eventx_cache_misses_total{instance_id}`, `eventx_cache_hit_ratio{instance_id}`
- `eventx_circuit_breaker_state{name,instance_id}`, `eventx_circuit_breaker_failures_total{name,instance_id}`
- `eventx_app_draining{instance_id}`
- `eventx_nodejs_*` default Node.js process/event-loop/heap metrics
