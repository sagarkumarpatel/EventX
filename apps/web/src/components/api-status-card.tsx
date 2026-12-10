'use client';

import { useQuery } from '@tanstack/react-query';
import type { DependencyStatus } from '@eventx/shared-types';
import { fetchApiHealth, fetchApiReadiness } from '@/lib/api-client';

function StatusBadge({ status }: { status: DependencyStatus }) {
  const styles: Record<DependencyStatus, string> = {
    up: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    down: 'bg-rose-100 text-rose-800 border-rose-200',
    not_configured: 'bg-amber-100 text-amber-800 border-amber-200',
  };

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium uppercase ${styles[status]}`}
    >
      {status}
    </span>
  );
}

export function ApiStatusCard() {
  const healthQuery = useQuery({
    queryKey: ['api-health'],
    queryFn: fetchApiHealth,
  });

  const readinessQuery = useQuery({
    queryKey: ['api-readiness'],
    queryFn: fetchApiReadiness,
  });

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Platform Connectivity</h2>
          <p className="text-sm text-slate-600">
            Live status from <code className="rounded bg-slate-100 px-1.5 py-0.5">/health</code> and{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5">/ready</code>
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void healthQuery.refetch();
            void readinessQuery.refetch();
          }}
          className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
        >
          Refresh
        </button>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-slate-100 bg-slate-50 p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
            API Liveness
          </div>
          {healthQuery.isLoading ? (
            <p className="mt-2 text-sm text-slate-600">Checking backend...</p>
          ) : healthQuery.isError ? (
            <p className="mt-2 text-sm text-rose-700">
              Backend offline or unreachable on configured API URL.
            </p>
          ) : (
            <div className="mt-2 flex items-center justify-between">
              <span className="text-sm font-medium text-slate-800">
                {healthQuery.data?.service}
              </span>
              <span className="rounded-full border border-emerald-200 bg-emerald-100 px-2.5 py-0.5 text-xs font-medium uppercase text-emerald-800">
                {healthQuery.data?.status}
              </span>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50 p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Infrastructure Readiness
          </div>
          {readinessQuery.isLoading ? (
            <p className="mt-2 text-sm text-slate-600">Checking dependencies...</p>
          ) : readinessQuery.isError ? (
            <p className="mt-2 text-sm text-rose-700">
              Unable to reach readiness probe. Start backend &amp; Docker services.
            </p>
          ) : (
            <ul className="mt-2 space-y-2 text-sm">
              <li className="flex items-center justify-between">
                <span className="text-slate-700">PostgreSQL</span>
                <StatusBadge status={readinessQuery.data?.checks.postgres ?? 'down'} />
              </li>
              <li className="flex items-center justify-between">
                <span className="text-slate-700">Redis</span>
                <StatusBadge status={readinessQuery.data?.checks.redis ?? 'down'} />
              </li>
              <li className="flex items-center justify-between">
                <span className="text-slate-700">RabbitMQ</span>
                <StatusBadge status={readinessQuery.data?.checks.rabbitmq ?? 'down'} />
              </li>
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
