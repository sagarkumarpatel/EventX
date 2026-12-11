import type { NextFunction, Request, Response } from 'express';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import type { CircuitBreaker } from '../shared/resilience';
import type { RedisCacheService } from './cache';

export interface MetricsCollectorOptions {
  instanceId: string;
  cacheService?: RedisCacheService;
  circuitBreakers?: CircuitBreaker[];
  isDraining?: () => boolean;
  includeDefaultMetrics?: boolean;
}

const CIRCUIT_STATE_VALUE: Record<'CLOSED' | 'HALF_OPEN' | 'OPEN', number> = {
  CLOSED: 0,
  HALF_OPEN: 1,
  OPEN: 2,
};

function resolveMatchedRoute(req: Request): string {
  const matched = req.route as { path?: unknown } | undefined;
  if (matched && typeof matched.path === 'string') {
    const combined = `${req.baseUrl}${matched.path}`;
    return combined.length > 1 && combined.endsWith('/') ? combined.slice(0, -1) : combined;
  }
  return 'UNMATCHED';
}

export class MetricsCollector {
  public readonly registry: Registry;
  private readonly httpRequestsTotal: Counter<string>;
  private readonly httpRequestDurationSeconds: Histogram<string>;
  private readonly cacheHitsGauge: Gauge<string>;
  private readonly cacheMissesGauge: Gauge<string>;
  private readonly cacheHitRatioGauge: Gauge<string>;
  private readonly circuitStateGauge: Gauge<string>;
  private readonly circuitFailuresGauge: Gauge<string>;
  private readonly drainingGauge: Gauge<string>;

  constructor(private readonly options: MetricsCollectorOptions) {
    this.registry = new Registry();
    this.registry.setDefaultLabels({ instance_id: options.instanceId });

    if (options.includeDefaultMetrics ?? true) {
      collectDefaultMetrics({
        register: this.registry,
        prefix: 'eventx_nodejs_',
      });
    }

    this.httpRequestsTotal = new Counter({
      name: 'eventx_http_requests_total',
      help: 'Total HTTP requests processed by EventX API',
      labelNames: ['method', 'route', 'status_code'],
      registers: [this.registry],
    });

    this.httpRequestDurationSeconds = new Histogram({
      name: 'eventx_http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'route', 'status_code'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
      registers: [this.registry],
    });

    this.cacheHitsGauge = new Gauge({
      name: 'eventx_cache_hits_total',
      help: 'Total Redis look-aside cache hits since instance boot',
      registers: [this.registry],
    });

    this.cacheMissesGauge = new Gauge({
      name: 'eventx_cache_misses_total',
      help: 'Total Redis look-aside cache misses since instance boot',
      registers: [this.registry],
    });

    this.cacheHitRatioGauge = new Gauge({
      name: 'eventx_cache_hit_ratio',
      help: 'Redis look-aside cache hit ratio (0..1)',
      registers: [this.registry],
    });

    this.circuitStateGauge = new Gauge({
      name: 'eventx_circuit_breaker_state',
      help: 'Circuit breaker state (0=CLOSED, 1=HALF_OPEN, 2=OPEN)',
      labelNames: ['name'],
      registers: [this.registry],
    });

    this.circuitFailuresGauge = new Gauge({
      name: 'eventx_circuit_breaker_failures_total',
      help: 'Total transient failures observed by circuit breaker',
      labelNames: ['name'],
      registers: [this.registry],
    });

    this.drainingGauge = new Gauge({
      name: 'eventx_app_draining',
      help: 'Whether this API replica is draining for shutdown (1=draining, 0=serving)',
      registers: [this.registry],
    });
  }

  public middleware = (req: Request, res: Response, next: NextFunction): void => {
    const startNs = process.hrtime.bigint();

    res.on('finish', () => {
      const route = resolveMatchedRoute(req);
      if (route === '/metrics' || route === '/api/v1/metrics') {
        return;
      }

      const elapsedSeconds = Number(process.hrtime.bigint() - startNs) / 1_000_000_000;
      const labels = {
        method: req.method,
        route,
        status_code: String(res.statusCode),
      };

      this.httpRequestsTotal.inc(labels);
      this.httpRequestDurationSeconds.observe(labels, elapsedSeconds);
    });

    next();
  };

  private syncSnapshotGauges(): void {
    if (this.options.cacheService) {
      const stats = this.options.cacheService.getStats();
      this.cacheHitsGauge.set(stats.hits);
      this.cacheMissesGauge.set(stats.misses);
      this.cacheHitRatioGauge.set(stats.hitRate);
    }

    for (const breaker of this.options.circuitBreakers ?? []) {
      const snap = breaker.getSnapshot();
      this.circuitStateGauge.set({ name: snap.name }, CIRCUIT_STATE_VALUE[snap.state]);
      this.circuitFailuresGauge.set({ name: snap.name }, snap.totalFailures);
    }

    this.drainingGauge.set(this.options.isDraining?.() ? 1 : 0);
  }

  public handleMetricsRequest = async (
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      this.syncSnapshotGauges();
      res.setHeader('Content-Type', this.registry.contentType);
      res.status(200).send(await this.registry.metrics());
    } catch (error) {
      next(error);
    }
  };
}
