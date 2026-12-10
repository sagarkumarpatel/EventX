import type { ApiErrorResponse } from '@eventx/shared-types';
import type { Request, Response } from 'express';
import rateLimit, {
  type IncrementResponse,
  type Options,
  type RateLimitRequestHandler,
  type Store,
} from 'express-rate-limit';
import type { Logger } from 'pino';

export interface RedisRateLimitClient {
  status: string;
  eval(script: string, numkeys: number, ...args: (string | number)[]): Promise<unknown>;
  decr(key: string): Promise<number>;
  del(key: string): Promise<number>;
}

const INCREMENT_SCRIPT = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
`;

export class FailOpenRedisRateLimitStore implements Store {
  private windowMs = 60_000;
  public readonly prefix: string;

  constructor(
    private readonly redis: RedisRateLimitClient,
    private readonly logger: Logger,
    prefix = 'rl:auth:',
  ) {
    this.prefix = prefix;
  }

  public init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  public async increment(key: string): Promise<IncrementResponse> {
    const namespacedKey = `${this.prefix}${key}`;
    try {
      const raw = await this.redis.eval(INCREMENT_SCRIPT, 1, namespacedKey, this.windowMs);
      if (Array.isArray(raw) && raw.length >= 2) {
        const totalHits = Number(raw[0]);
        const ttlMs = Math.max(0, Number(raw[1]));
        return {
          totalHits: Number.isFinite(totalHits) ? totalHits : 1,
          resetTime: new Date(Date.now() + ttlMs),
        };
      }
    } catch (err) {
      this.logger.warn(
        { err, key: namespacedKey },
        'Redis rate limit increment failed; failing open',
      );
    }

    return {
      totalHits: 1,
      resetTime: new Date(Date.now() + this.windowMs),
    };
  }

  public async decrement(key: string): Promise<void> {
    try {
      await this.redis.decr(`${this.prefix}${key}`);
    } catch (err) {
      this.logger.warn({ err, key }, 'Redis rate limit decrement failed');
    }
  }

  public async resetKey(key: string): Promise<void> {
    try {
      await this.redis.del(`${this.prefix}${key}`);
    } catch (err) {
      this.logger.warn({ err, key }, 'Redis rate limit resetKey failed');
    }
  }
}

export interface CreateRateLimiterOptions {
  windowMs: number;
  max: number;
  redis?: RedisRateLimitClient;
  logger: Logger;
  prefix?: string;
}

export function createRateLimiter(options: CreateRateLimiterOptions): RateLimitRequestHandler {
  const store = options.redis
    ? new FailOpenRedisRateLimitStore(options.redis, options.logger, options.prefix)
    : undefined;

  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...(store ? { store } : {}),
    handler: (_req: Request, res: Response) => {
      const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : undefined;

      const body: ApiErrorResponse = {
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests, please try again later',
        },
        ...(requestId ? { requestId } : {}),
      };

      res.status(429).json(body);
    },
  });
}
