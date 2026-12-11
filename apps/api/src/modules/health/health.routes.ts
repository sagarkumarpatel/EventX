import { Router } from 'express';
import type { RedisCacheService } from '../../infrastructure/cache';
import type { CircuitBreaker } from '../../shared/resilience';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import type { ReadinessProbes } from './health.types';

export function createHealthRouter(
  probes?: ReadinessProbes,
  cacheService?: RedisCacheService,
  instanceId = 'api-local',
  circuitBreakers: CircuitBreaker[] = [],
  isDraining: () => boolean = () => false,
): Router {
  const router = Router();
  const service = new HealthService(probes, instanceId, isDraining);
  const controller = new HealthController(service, cacheService, circuitBreakers);

  router.get('/health', controller.liveness);
  router.get('/ready', controller.readiness);
  router.get('/health/cache', controller.cacheStats);
  router.get('/health/resilience', controller.resilience);

  return router;
}
