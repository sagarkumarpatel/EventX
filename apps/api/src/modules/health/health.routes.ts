import { Router } from 'express';
import type { RedisCacheService } from '../../infrastructure/cache';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import type { ReadinessProbes } from './health.types';

export function createHealthRouter(
  probes?: ReadinessProbes,
  cacheService?: RedisCacheService,
  instanceId = 'api-local',
): Router {
  const router = Router();
  const service = new HealthService(probes, instanceId);
  const controller = new HealthController(service, cacheService);

  router.get('/health', controller.liveness);
  router.get('/ready', controller.readiness);
  router.get('/health/cache', controller.cacheStats);

  return router;
}
