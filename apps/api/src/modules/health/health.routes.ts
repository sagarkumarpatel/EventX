import { Router } from 'express';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import type { ReadinessProbes } from './health.types';

export function createHealthRouter(probes?: ReadinessProbes): Router {
  const router = Router();
  const service = new HealthService(probes);
  const controller = new HealthController(service);

  router.get('/health', controller.liveness);
  router.get('/ready', controller.readiness);

  return router;
}
