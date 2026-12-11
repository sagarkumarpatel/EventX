import type { DependencyStatus } from '@eventx/shared-types';

export type DependencyProbe = () => Promise<DependencyStatus>;

export interface ReadinessProbes {
  postgres: DependencyProbe;
  redis: DependencyProbe;
  rabbitmq: DependencyProbe;
}

export interface LivenessStatus {
  status: 'ok';
  service: string;
  instanceId: string;
  timestamp: string;
  uptimeSeconds: number;
}
