import type { DependencyStatus, ReadinessStatusResponse } from '@eventx/shared-types';
import type { DependencyProbe, LivenessStatus, ReadinessProbes } from './health.types';

const DEFAULT_PROBE_TIMEOUT_MS = 2000;

export const defaultReadinessProbes: ReadinessProbes = {
  postgres: async () => 'not_configured',
  redis: async () => 'not_configured',
  rabbitmq: async () => 'not_configured',
};

async function runProbeWithTimeout(probe: DependencyProbe): Promise<DependencyStatus> {
  let timeoutId: NodeJS.Timeout | undefined;
  try {
    const timeoutPromise = new Promise<DependencyStatus>((resolve) => {
      timeoutId = setTimeout(() => resolve('down'), DEFAULT_PROBE_TIMEOUT_MS);
    });
    return await Promise.race([probe(), timeoutPromise]);
  } catch {
    return 'down';
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

export class HealthService {
  constructor(
    private readonly probes: ReadinessProbes = defaultReadinessProbes,
    private readonly instanceId = 'api-local',
    private readonly isDraining: () => boolean = () => false,
  ) {}

  public getLiveness(): LivenessStatus {
    return {
      status: 'ok',
      service: 'eventx-api',
      instanceId: this.instanceId,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
    };
  }

  public async getReadiness(): Promise<ReadinessStatusResponse> {
    if (this.isDraining()) {
      return {
        status: 'draining',
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
        checks: {
          postgres: 'not_configured',
          redis: 'not_configured',
          rabbitmq: 'not_configured',
        },
      };
    }

    const [postgres, redis, rabbitmq] = await Promise.all([
      runProbeWithTimeout(this.probes.postgres),
      runProbeWithTimeout(this.probes.redis),
      runProbeWithTimeout(this.probes.rabbitmq),
    ]);

    const hasDownDependency = postgres === 'down' || redis === 'down' || rabbitmq === 'down';

    return {
      status: hasDownDependency ? 'degraded' : 'ok',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      checks: {
        postgres,
        redis,
        rabbitmq,
      },
    };
  }
}
