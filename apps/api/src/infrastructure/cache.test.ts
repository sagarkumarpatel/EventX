import { describe, expect, it } from 'vitest';
import { RedisCacheService, type RedisCacheBackend } from './cache';

function createInMemoryRedisBackend(initialStatus = 'ready'): {
  backend: RedisCacheBackend;
  store: Map<string, string>;
} {
  const store = new Map<string, string>();
  const backend: RedisCacheBackend = {
    status: initialStatus,
    connect: async () => {
      backend.status = 'ready';
    },
    get: async (key) => store.get(key) ?? null,
    set: async (key, value) => {
      store.set(key, value);
      return 'OK';
    },
    del: async (...keys) => {
      let count = 0;
      for (const k of keys) {
        if (store.delete(k)) {
          count += 1;
        }
      }
      return count;
    },
    incr: async (key) => {
      const current = Number.parseInt(store.get(key) ?? '1', 10);
      const next = (Number.isFinite(current) ? current : 1) + 1;
      store.set(key, String(next));
      return next;
    },
  };
  return { backend, store };
}

describe('RedisCacheService', () => {
  it('tracks hits, misses, writes, namespace versions, and invalidations', async () => {
    const { backend, store } = createInMemoryRedisBackend('wait');
    const cache = new RedisCacheService(backend);

    const miss = await cache.getJson<{ id: string }>('event:1');
    expect(miss).toEqual({ value: null, cacheStatus: 'MISS' });

    const saved = await cache.setJson('event:1', { id: '1', title: 'Live' }, 60);
    expect(saved).toBe(true);

    const hit = await cache.getJson<{ id: string; title: string }>('event:1');
    expect(hit).toEqual({ value: { id: '1', title: 'Live' }, cacheStatus: 'HIT' });

    expect(await cache.getNamespaceVersion('events:list:v')).toBe(1);
    expect(await cache.bumpNamespaceVersion('events:list:v')).toBe(2);
    expect(await cache.getNamespaceVersion('events:list:v')).toBe(2);

    const removed = await cache.del('event:1');
    expect(removed).toBe(1);
    expect(store.has('event:1')).toBe(false);

    const stats = cache.getStats();
    expect(stats).toEqual({
      hits: 1,
      misses: 1,
      bypasses: 0,
      sets: 1,
      invalidations: 2,
      hitRate: 0.5,
    });
  });

  it('fails open cleanly (BYPASS) when Redis is absent, offline, errors, or stores invalid JSON', async () => {
    const noRedisCache = new RedisCacheService(undefined);
    expect(await noRedisCache.getJson('event:1')).toEqual({ value: null, cacheStatus: 'BYPASS' });
    expect(await noRedisCache.setJson('event:1', { ok: true }, 30)).toBe(false);
    expect(noRedisCache.getStats().bypasses).toBe(1);

    const brokenBackend: RedisCacheBackend = {
      status: 'ready',
      get: async () => {
        throw new Error('ECONNREFUSED');
      },
      set: async () => {
        throw new Error('ECONNREFUSED');
      },
      del: async () => {
        throw new Error('ECONNREFUSED');
      },
      incr: async () => {
        throw new Error('ECONNREFUSED');
      },
    };
    const brokenCache = new RedisCacheService(brokenBackend);
    expect(await brokenCache.getJson('k')).toEqual({ value: null, cacheStatus: 'BYPASS' });
    expect(await brokenCache.setJson('k', { a: 1 }, 10)).toBe(false);
    expect(await brokenCache.del('k')).toBe(0);
    expect(await brokenCache.bumpNamespaceVersion('v')).toBe(1);

    const { backend, store } = createInMemoryRedisBackend('ready');
    store.set('corrupt', '{not-json');
    const corruptCache = new RedisCacheService(backend);
    expect(await corruptCache.getJson('corrupt')).toEqual({ value: null, cacheStatus: 'MISS' });
  });
});
