import type { Logger } from 'pino';
import { AppError, ServiceUnavailableError } from './errors';

export type CircuitBreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerSnapshot {
  name: string;
  state: CircuitBreakerState;
  consecutiveFailures: number;
  failureThreshold: number;
  resetTimeoutMs: number;
  openedAt: string | null;
  totalSuccesses: number;
  totalFailures: number;
  totalShortCircuited: number;
}

export interface CircuitBreakerConfig {
  name: string;
  failureThreshold: number;
  resetTimeoutMs: number;
  halfOpenMaxProbes?: number;
  shouldTrip?: (error: unknown) => boolean;
  nowFn?: () => number;
  logger?: Logger;
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  isRetryable?: (error: unknown) => boolean;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
  logger?: Logger;
  operationName?: string;
}

export function isTransientError(error: unknown): boolean {
  if (error instanceof AppError) {
    return error.statusCode >= 500;
  }
  return true;
}

export async function withTimeout<T>(
  operation: () => Promise<T>,
  timeoutMs: number,
  operationName = 'External operation',
): Promise<T> {
  const safeTimeoutMs = Math.max(10, Math.floor(timeoutMs));
  let timer: NodeJS.Timeout | undefined;

  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new ServiceUnavailableError(`${operationName} timed out after ${safeTimeoutMs}ms`));
      }, safeTimeoutMs);
    });

    return await Promise.race([operation(), timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? 3));
  const baseDelayMs = Math.max(1, Math.floor(options.baseDelayMs ?? 100));
  const maxDelayMs = Math.max(baseDelayMs, Math.floor(options.maxDelayMs ?? 2_000));
  const isRetryable = options.isRetryable ?? isTransientError;
  const sleepFn = options.sleepFn ?? defaultSleep;
  const randomFn = options.randomFn ?? Math.random;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !isRetryable(error)) {
        throw error;
      }

      const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const delayMs = Math.floor(randomFn() * ceiling);
      options.logger?.warn(
        {
          err: error,
          operation: options.operationName ?? 'external',
          attempt,
          maxAttempts,
          delayMs,
        },
        'Transient external failure; retrying with exponential backoff and jitter',
      );
      await sleepFn(delayMs);
    }
  }

  throw lastError;
}

export class CircuitBreaker {
  private state: CircuitBreakerState = 'CLOSED';
  private consecutiveFailures = 0;
  private openedAtMs: number | null = null;
  private halfOpenInFlight = 0;
  private totalSuccesses = 0;
  private totalFailures = 0;
  private totalShortCircuited = 0;

  private readonly halfOpenMaxProbes: number;
  private readonly shouldTrip: (error: unknown) => boolean;
  private readonly nowFn: () => number;

  constructor(private readonly config: CircuitBreakerConfig) {
    this.halfOpenMaxProbes = Math.max(1, config.halfOpenMaxProbes ?? 1);
    this.shouldTrip = config.shouldTrip ?? isTransientError;
    this.nowFn = config.nowFn ?? Date.now;
  }

  public async execute<T>(operation: () => Promise<T>): Promise<T> {
    const now = this.nowFn();

    if (this.state === 'OPEN') {
      if (this.openedAtMs !== null && now - this.openedAtMs >= this.config.resetTimeoutMs) {
        this.state = 'HALF_OPEN';
        this.halfOpenInFlight = 0;
        this.config.logger?.info(
          { circuit: this.config.name },
          'Circuit breaker transitioned OPEN -> HALF_OPEN',
        );
      } else {
        this.totalShortCircuited += 1;
        throw new ServiceUnavailableError(
          `${this.config.name} is temporarily unavailable (circuit OPEN)`,
        );
      }
    }

    const isHalfOpenProbe = this.state === 'HALF_OPEN';
    if (isHalfOpenProbe) {
      if (this.halfOpenInFlight >= this.halfOpenMaxProbes) {
        this.totalShortCircuited += 1;
        throw new ServiceUnavailableError(
          `${this.config.name} circuit breaker recovery probe already in progress`,
        );
      }
      this.halfOpenInFlight += 1;
    }

    try {
      const result = await operation();
      this.onSuccess(isHalfOpenProbe);
      return result;
    } catch (error) {
      this.onFailure(error, isHalfOpenProbe);
      throw error;
    } finally {
      if (isHalfOpenProbe && this.halfOpenInFlight > 0) {
        this.halfOpenInFlight -= 1;
      }
    }
  }

  private onSuccess(wasHalfOpen: boolean): void {
    this.totalSuccesses += 1;
    this.consecutiveFailures = 0;
    if (wasHalfOpen && this.state === 'HALF_OPEN') {
      this.state = 'CLOSED';
      this.openedAtMs = null;
      this.config.logger?.info(
        { circuit: this.config.name },
        'Circuit breaker recovered HALF_OPEN -> CLOSED',
      );
    }
  }

  private onFailure(error: unknown, wasHalfOpen: boolean): void {
    if (!this.shouldTrip(error)) {
      return;
    }

    this.totalFailures += 1;

    if (wasHalfOpen || this.state === 'HALF_OPEN') {
      this.state = 'OPEN';
      this.openedAtMs = this.nowFn();
      this.config.logger?.error(
        { err: error, circuit: this.config.name },
        'Circuit breaker probe failed HALF_OPEN -> OPEN',
      );
      return;
    }

    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.config.failureThreshold) {
      this.state = 'OPEN';
      this.openedAtMs = this.nowFn();
      this.config.logger?.error(
        {
          err: error,
          circuit: this.config.name,
          consecutiveFailures: this.consecutiveFailures,
          threshold: this.config.failureThreshold,
        },
        'Circuit breaker tripped CLOSED -> OPEN',
      );
    }
  }

  public getSnapshot(): CircuitBreakerSnapshot {
    return {
      name: this.config.name,
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      failureThreshold: this.config.failureThreshold,
      resetTimeoutMs: this.config.resetTimeoutMs,
      openedAt: this.openedAtMs !== null ? new Date(this.openedAtMs).toISOString() : null,
      totalSuccesses: this.totalSuccesses,
      totalFailures: this.totalFailures,
      totalShortCircuited: this.totalShortCircuited,
    };
  }
}
