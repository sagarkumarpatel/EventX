import { describe, expect, it, vi } from 'vitest';
import { BadRequestError, ServiceUnavailableError } from './errors';
import { CircuitBreaker, withRetry, withTimeout } from './resilience';

describe('Resilience primitives (timeout, jittered retry, circuit breaker)', () => {
  it('enforces withTimeout deadline cleanly when an operation hangs', async () => {
    const fast = await withTimeout(async () => 'ok', 200, 'fastOp');
    expect(fast).toBe('ok');

    await expect(
      withTimeout(
        () => new Promise<string>((resolve) => setTimeout(() => resolve('late'), 500)),
        25,
        'slowOp',
      ),
    ).rejects.toThrow(ServiceUnavailableError);
  });

  it('retries transient errors with capped exponential backoff + jitter and skips 4xx errors', async () => {
    let attempts = 0;
    const sleepDelays: number[] = [];

    const result = await withRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new Error('ECONNRESET');
        }
        return 'recovered';
      },
      {
        maxAttempts: 4,
        baseDelayMs: 50,
        maxDelayMs: 120,
        randomFn: () => 0.5,
        sleepFn: async (ms) => {
          sleepDelays.push(ms);
        },
      },
    );

    expect(result).toBe('recovered');
    expect(attempts).toBe(3);
    // Attempt 1 ceiling 50 * 0.5 = 25; Attempt 2 ceiling 100 * 0.5 = 50
    expect(sleepDelays).toEqual([25, 50]);

    // 4xx BadRequestError must fail fast without retrying
    let clientErrors = 0;
    await expect(
      withRetry(
        async () => {
          clientErrors += 1;
          throw new BadRequestError('Invalid card format');
        },
        {
          maxAttempts: 3,
          sleepFn: async () => {},
        },
      ),
    ).rejects.toThrow(BadRequestError);
    expect(clientErrors).toBe(1);
  });

  it('transitions CircuitBreaker CLOSED -> OPEN -> HALF_OPEN -> CLOSED and ignores 4xx faults', async () => {
    let fakeNow = 1_000;
    const breaker = new CircuitBreaker({
      name: 'test-upstream',
      failureThreshold: 2,
      resetTimeoutMs: 500,
      nowFn: () => fakeNow,
    });

    // 4xx errors never trip the breaker
    await expect(
      breaker.execute(async () => {
        throw new BadRequestError('Validation failed');
      }),
    ).rejects.toThrow(BadRequestError);
    expect(breaker.getSnapshot().state).toBe('CLOSED');
    expect(breaker.getSnapshot().consecutiveFailures).toBe(0);

    // 2 consecutive transient failures trip CLOSED -> OPEN
    for (let i = 0; i < 2; i += 1) {
      await expect(
        breaker.execute(async () => {
          throw new ServiceUnavailableError('Gateway 502');
        }),
      ).rejects.toThrow(ServiceUnavailableError);
    }
    expect(breaker.getSnapshot().state).toBe('OPEN');

    // Calls while OPEN short-circuit immediately without invoking fn
    const skippedFn = vi.fn(async () => 'never');
    await expect(breaker.execute(skippedFn)).rejects.toThrow(/circuit OPEN/);
    expect(skippedFn).not.toHaveBeenCalled();
    expect(breaker.getSnapshot().totalShortCircuited).toBe(1);

    // Failed HALF_OPEN probe immediately re-opens circuit
    fakeNow += 600;
    await expect(
      breaker.execute(async () => {
        throw new ServiceUnavailableError('Still down');
      }),
    ).rejects.toThrow(ServiceUnavailableError);
    expect(breaker.getSnapshot().state).toBe('OPEN');

    // Successful HALF_OPEN probe restores CLOSED
    fakeNow += 600;
    const recovered = await breaker.execute(async () => 'healthy');
    expect(recovered).toBe('healthy');
    expect(breaker.getSnapshot().state).toBe('CLOSED');
    expect(breaker.getSnapshot().consecutiveFailures).toBe(0);
    expect(breaker.getSnapshot().totalSuccesses).toBe(1);
  });
});
