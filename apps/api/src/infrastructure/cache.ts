import type { CacheLookupStatus, CacheStatsDto } from '@eventx/shared-types';
import type { Logger } from 'pino';

export interface RedisCacheBackend {
  status: string;
  connect?(): Promise<void>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', durationSeconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  incr(key: string): Promise<number>;
}

export function isRedisCacheBackend(candidate: unknown): candidate is RedisCacheBackend {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }
  const c = candidate as Partial<RedisCacheBackend>;
  return (
    typeof c.status === 'string' &&
    typeof c.get === 'function' &&
    typeof c.set === 'function' &&
    typeof c.del === 'function' &&
    typeof c.incr === 'function'
  );
}

export interface CacheGetResult<T> {
  value: T | null;
  cacheStatus: CacheLookupStatus;
}

export class RedisCacheService {
  private hits = 0;
  private misses = 0;
  private bypasses = 0;
  private sets = 0;
  private invalidations = 0;

  constructor(
    private readonly redis?: RedisCacheBackend,
    private readonly logger?: Logger,
  ) {}

  private async ensureReady(): Promise<boolean> {
    if (!this.redis) {
      return false;
    }

    if (this.redis.status === 'ready') {
      return true;
    }

    if (this.redis.status === 'wait' && this.redis.connect) {
      try {
        await this.redis.connect();
        return (this.redis.status as string) === 'ready';
      } catch (err) {
        this.logger?.warn({ err }, 'Redis cache connection failed; failing open to database');
        return false;
      }
    }

    return false;
  }

  public async getJson<T>(key: string): Promise<CacheGetResult<T>> {
    if (!(await this.ensureReady()) || !this.redis) {
      this.bypasses += 1;
      return { value: null, cacheStatus: 'BYPASS' };
    }

    let raw: string | null;
    try {
      raw = await this.redis.get(key);
    } catch (err) {
      this.bypasses += 1;
      this.logger?.warn({ err, key }, 'Redis cache read failed; falling back to PostgreSQL');
      return { value: null, cacheStatus: 'BYPASS' };
    }

    if (raw === null) {
      this.misses += 1;
      this.logger?.debug({ key, cacheStatus: 'MISS' }, 'Cache lookup miss');
      return { value: null, cacheStatus: 'MISS' };
    }

    try {
      const parsed = JSON.parse(raw) as T;
      this.hits += 1;
      this.logger?.debug({ key, cacheStatus: 'HIT' }, 'Cache lookup hit');
      return { value: parsed, cacheStatus: 'HIT' };
    } catch (err) {
      this.misses += 1;
      this.logger?.warn({ err, key }, 'Corrupt JSON in cache entry; treating as cache miss');
      return { value: null, cacheStatus: 'MISS' };
    }
  }

  public async setJson(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    if (!(await this.ensureReady()) || !this.redis) {
      return false;
    }

    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    try {
      await this.redis.set(key, JSON.stringify(value), 'EX', safeTtl);
      this.sets += 1;
      return true;
    } catch (err) {
      this.logger?.warn({ err, key }, 'Redis cache write failed');
      return false;
    }
  }

  public async del(...keys: string[]): Promise<number> {
    const cleanKeys = keys.filter((key) => key.length > 0);
    if (cleanKeys.length === 0 || !(await this.ensureReady()) || !this.redis) {
      return 0;
    }

    try {
      const removed = await this.redis.del(...cleanKeys);
      this.invalidations += cleanKeys.length;
      this.logger?.debug({ keys: cleanKeys, removed }, 'Invalidated cache keys');
      return removed;
    } catch (err) {
      this.logger?.warn({ err, keys: cleanKeys }, 'Redis cache key deletion failed');
      return 0;
    }
  }

  public async getNamespaceVersion(namespaceKey: string): Promise<number> {
    if (!(await this.ensureReady()) || !this.redis) {
      return 1;
    }

    try {
      const raw = await this.redis.get(namespaceKey);
      if (!raw) {
        return 1;
      }
      const parsed = Number.parseInt(raw, 10);
      return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
    } catch (err) {
      this.logger?.warn({ err, namespaceKey }, 'Failed reading cache namespace version');
      return 1;
    }
  }

  public async bumpNamespaceVersion(namespaceKey: string): Promise<number> {
    if (!(await this.ensureReady()) || !this.redis) {
      return 1;
    }

    try {
      const next = await this.redis.incr(namespaceKey);
      this.invalidations += 1;
      this.logger?.debug({ namespaceKey, version: next }, 'Bumped cache namespace version');
      return next;
    } catch (err) {
      this.logger?.warn({ err, namespaceKey }, 'Failed incrementing cache namespace version');
      return 1;
    }
  }

  public getStats(): CacheStatsDto {
    const totalLookups = this.hits + this.misses;
    return {
      hits: this.hits,
      misses: this.misses,
      bypasses: this.bypasses,
      sets: this.sets,
      invalidations: this.invalidations,
      hitRate: totalLookups > 0 ? Number((this.hits / totalLookups).toFixed(4)) : 0,
    };
  }

  public resetStats(): void {
    this.hits = 0;
    this.misses = 0;
    this.bypasses = 0;
    this.sets = 0;
    this.invalidations = 0;
  }
}
