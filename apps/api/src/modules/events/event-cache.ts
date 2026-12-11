import type {
  CacheLookupStatus,
  EventDto,
  PaginationMeta,
  PopularEventDto,
} from '@eventx/shared-types';
import type { RedisCacheService } from '../../infrastructure/cache';
import { hashToken } from '../../shared/crypto';

export const EVENTS_LIST_VERSION_KEY = 'events:list:version';
export const EVENTS_POPULAR_VERSION_KEY = 'events:popular:version';

export interface EventCacheTtlConfig {
  detailTtlSeconds: number;
  listTtlSeconds: number;
  popularTtlSeconds: number;
}

export interface CachedEventListPayload {
  events: EventDto[];
  meta: PaginationMeta;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class EventCacheCoordinator {
  constructor(
    private readonly cache: RedisCacheService,
    private readonly ttls: EventCacheTtlConfig,
  ) {}

  public static detailIdKey(eventId: string): string {
    return `event:detail:id:${eventId}`;
  }

  public static detailSlugKey(slug: string): string {
    return `event:detail:slug:${slug}`;
  }

  public static lookupKey(idOrSlug: string): string {
    return UUID_REGEX.test(idOrSlug)
      ? EventCacheCoordinator.detailIdKey(idOrSlug)
      : EventCacheCoordinator.detailSlugKey(idOrSlug);
  }

  public async getPublicEvent(
    idOrSlug: string,
  ): Promise<{ value: EventDto | null; cacheStatus: CacheLookupStatus }> {
    return this.cache.getJson<EventDto>(EventCacheCoordinator.lookupKey(idOrSlug));
  }

  public async setPublicEvent(event: EventDto): Promise<void> {
    await Promise.all([
      this.cache.setJson(
        EventCacheCoordinator.detailIdKey(event.id),
        event,
        this.ttls.detailTtlSeconds,
      ),
      this.cache.setJson(
        EventCacheCoordinator.detailSlugKey(event.slug),
        event,
        this.ttls.detailTtlSeconds,
      ),
    ]);
  }

  public async getPublicEventsList(normalizedQuery: Record<string, unknown>): Promise<{
    key: string;
    value: CachedEventListPayload | null;
    cacheStatus: CacheLookupStatus;
  }> {
    const version = await this.cache.getNamespaceVersion(EVENTS_LIST_VERSION_KEY);
    const queryHash = hashToken(JSON.stringify(normalizedQuery));
    const key = `events:list:v${version}:${queryHash}`;
    const result = await this.cache.getJson<CachedEventListPayload>(key);
    return { key, ...result };
  }

  public async setPublicEventsList(key: string, payload: CachedEventListPayload): Promise<void> {
    await this.cache.setJson(key, payload, this.ttls.listTtlSeconds);
  }

  public async getPopularEvents(limit: number): Promise<{
    key: string;
    value: PopularEventDto[] | null;
    cacheStatus: CacheLookupStatus;
  }> {
    const version = await this.cache.getNamespaceVersion(EVENTS_POPULAR_VERSION_KEY);
    const key = `events:popular:v${version}:limit:${limit}`;
    const result = await this.cache.getJson<PopularEventDto[]>(key);
    return { key, ...result };
  }

  public async setPopularEvents(key: string, events: PopularEventDto[]): Promise<void> {
    await this.cache.setJson(key, events, this.ttls.popularTtlSeconds);
  }

  public async invalidateEvent(eventId: string, slug?: string): Promise<void> {
    const keys = [EventCacheCoordinator.detailIdKey(eventId)];
    if (slug) {
      keys.push(EventCacheCoordinator.detailSlugKey(slug));
    }
    await Promise.all([
      this.cache.del(...keys),
      this.cache.bumpNamespaceVersion(EVENTS_LIST_VERSION_KEY),
      this.cache.bumpNamespaceVersion(EVENTS_POPULAR_VERSION_KEY),
    ]);
  }

  public async invalidateVenueEvents(events: Array<{ id: string; slug: string }>): Promise<void> {
    const keys = events.flatMap((evt) => [
      EventCacheCoordinator.detailIdKey(evt.id),
      EventCacheCoordinator.detailSlugKey(evt.slug),
    ]);
    await Promise.all([
      this.cache.del(...keys),
      this.cache.bumpNamespaceVersion(EVENTS_LIST_VERSION_KEY),
      this.cache.bumpNamespaceVersion(EVENTS_POPULAR_VERSION_KEY),
    ]);
  }
}
