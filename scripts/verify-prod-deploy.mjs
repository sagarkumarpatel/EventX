#!/usr/bin/env node
/**
 * EventX Automated Production Deployment & Migration Verification Script.
 *
 * Validates Docker Compose config, checks one-shot Prisma migration exit status
 * and service health checks (unless --skip-docker is set), and probes live edge,
 * API load-balancing, /metrics access control, Prometheus targets, and Grafana health.
 */

/* global fetch */
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import fs from 'node:fs';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

function parseArgs(argv) {
  const options = {
    envFile: '.env.production',
    composeFile: 'docker-compose.prod.yml',
    baseUrl: 'http://127.0.0.1:8080',
    prometheusUrl: 'http://127.0.0.1:9090',
    grafanaUrl: 'http://127.0.0.1:3001',
    waitSeconds: 60,
    skipDocker: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];

    if (arg === '--skip-docker') {
      options.skipDocker = true;
    } else if (arg === '--env-file' && next) {
      options.envFile = next;
      i += 1;
    } else if (arg === '--compose-file' && next) {
      options.composeFile = next;
      i += 1;
    } else if (arg === '--base-url' && next) {
      options.baseUrl = next.replace(/\/+$/, '');
      i += 1;
    } else if (arg === '--prometheus-url' && next) {
      options.prometheusUrl = next.replace(/\/+$/, '');
      i += 1;
    } else if (arg === '--grafana-url' && next) {
      options.grafanaUrl = next.replace(/\/+$/, '');
      i += 1;
    } else if (arg === '--wait-seconds' && next) {
      options.waitSeconds = Number.parseInt(next, 10) || 60;
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: node scripts/verify-prod-deploy.mjs [options]',
          '',
          'Options:',
          '  --env-file <path>        Env file for docker compose (default: .env.production)',
          '  --compose-file <path>    Compose file path (default: docker-compose.prod.yml)',
          '  --base-url <url>         Edge Nginx URL (default: http://127.0.0.1:8080)',
          '  --prometheus-url <url>   Prometheus URL (default: http://127.0.0.1:9090)',
          '  --grafana-url <url>      Grafana URL (default: http://127.0.0.1:3001)',
          '  --wait-seconds <n>       HTTP retry deadline in seconds (default: 60)',
          '  --skip-docker            Skip docker compose CLI inspections (HTTP probes only)',
        ].join('\n'),
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  return options;
}

function runCompose(options, args) {
  return execFileSync(
    'docker',
    ['compose', '--env-file', options.envFile, '-f', options.composeFile, ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
}

function verifyDockerComposeState(options) {
  if (!fs.existsSync(options.envFile)) {
    throw new Error(`Env file not found: ${options.envFile}`);
  }
  if (!fs.existsSync(options.composeFile)) {
    throw new Error(`Compose file not found: ${options.composeFile}`);
  }

  runCompose(options, ['config', '--quiet']);

  const rawPs = runCompose(options, ['ps', '-a', '--format', 'json']);
  const entries = rawPs
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));

  const requiredHealthy = [
    'postgres',
    'redis',
    'rabbitmq',
    'api-1',
    'api-2',
    'web',
    'nginx',
    'prometheus',
    'grafana',
  ];

  const byService = new Map(entries.map((entry) => [entry.Service, entry]));
  const migrate = byService.get('migrate');
  if (!migrate || migrate.State !== 'exited' || migrate.ExitCode !== 0) {
    throw new Error(
      `Migration job did not complete cleanly: ${migrate ? `${migrate.State} (exit ${migrate.ExitCode})` : 'missing'}`,
    );
  }

  for (const service of requiredHealthy) {
    const entry = byService.get(service);
    if (!entry || entry.State !== 'running' || (entry.Health && entry.Health !== 'healthy')) {
      throw new Error(
        `Service "${service}" unhealthy or not running: ${entry ? `${entry.State}/${entry.Health}` : 'missing'}`,
      );
    }
  }
}

async function fetchWithDeadline(url, deadlineMs, validate) {
  let lastError = null;
  while (Date.now() < deadlineMs) {
    try {
      const response = await fetch(url);
      const body = await response.text();
      await validate(response, body);
      return { status: response.status, headers: response.headers, body };
    } catch (err) {
      lastError = err;
      await delay(1500);
    }
  }
  throw new Error(
    `Probe failed for ${url}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

async function runHttpVerification(options) {
  const deadlineMs = Date.now() + options.waitSeconds * 1000;
  const results = [];

  await fetchWithDeadline(`${options.baseUrl}/nginx-health`, deadlineMs, (res, body) => {
    if (res.status !== 200 || !body.includes('ok')) {
      throw new Error(`Expected 200 ok, got ${res.status}`);
    }
  });
  results.push('Edge /nginx-health -> 200 ok');

  await fetchWithDeadline(`${options.baseUrl}/ready`, deadlineMs, (res, body) => {
    if (res.status !== 200) {
      throw new Error(`Expected 200 on /ready, got ${res.status}`);
    }
    const parsed = JSON.parse(body);
    const checks = parsed?.data?.checks;
    if (
      parsed?.data?.status !== 'ok' ||
      checks?.postgres !== 'up' ||
      checks?.redis !== 'up' ||
      checks?.rabbitmq !== 'up'
    ) {
      throw new Error(`Readiness dependencies degraded: ${body}`);
    }
  });
  results.push('API /ready -> 200 (postgres=up, redis=up, rabbitmq=up)');

  const seenInstances = new Set();
  for (let i = 0; i < 6; i += 1) {
    const res = await fetch(`${options.baseUrl}/api/v1/events`);
    if (res.status !== 200) {
      throw new Error(`Expected 200 from /api/v1/events, got ${res.status}`);
    }
    const instanceId = res.headers.get('x-instance-id');
    if (instanceId) {
      seenInstances.add(instanceId);
    }
  }
  results.push(
    `API /api/v1/events -> 200 (served by: ${[...seenInstances].sort().join(', ') || 'unknown'})`,
  );

  await fetchWithDeadline(`${options.baseUrl}/`, deadlineMs, (res, body) => {
    if (res.status !== 200 || !body.includes('EventX')) {
      throw new Error(`Unexpected web root response: ${res.status}`);
    }
    if (res.headers.get('x-content-type-options') !== 'nosniff') {
      throw new Error('Missing X-Content-Type-Options: nosniff header');
    }
  });
  results.push('Web / -> 200 HTML with security headers');

  for (const metricsPath of ['/metrics', '/api/v1/metrics']) {
    const res = await fetch(`${options.baseUrl}${metricsPath}`);
    if (res.status !== 403) {
      throw new Error(`Expected 403 blocking public ${metricsPath}, got ${res.status}`);
    }
  }
  results.push('Edge /metrics & /api/v1/metrics -> 403 Forbidden (edge blocked)');

  await fetchWithDeadline(`${options.prometheusUrl}/api/v1/targets`, deadlineMs, (res, body) => {
    if (res.status !== 200) {
      throw new Error(`Prometheus targets returned ${res.status}`);
    }
    const parsed = JSON.parse(body);
    const apiTargets = (parsed?.data?.activeTargets ?? []).filter(
      (target) => target?.labels?.job === 'eventx-api',
    );
    if (apiTargets.length < 2 || apiTargets.some((target) => target.health !== 'up')) {
      throw new Error(`Expected >=2 healthy eventx-api Prometheus targets, got ${body}`);
    }
  });
  results.push('Prometheus /api/v1/targets -> api-1 & api-2 UP');

  await fetchWithDeadline(`${options.grafanaUrl}/api/health`, deadlineMs, (res, body) => {
    if (res.status !== 200) {
      throw new Error(`Grafana health returned ${res.status}`);
    }
    const parsed = JSON.parse(body);
    if (parsed?.database !== 'ok') {
      throw new Error(`Grafana DB not ok: ${body}`);
    }
  });
  results.push('Grafana /api/health -> 200 (database=ok)');

  return results;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.skipDocker) {
    verifyDockerComposeState(options);
    console.log('PASS: Docker Compose config, Prisma migrate exit(0), and container health checks');
  }

  const probeResults = await runHttpVerification(options);
  for (const line of probeResults) {
    console.log(`PASS: ${line}`);
  }
}

main().catch((error) => {
  console.error(`FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
