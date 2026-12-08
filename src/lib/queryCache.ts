interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
  lastAccess: number;
}

export interface FetchCacheOptions {
  /** Force a fresh network fetch even if cached data is within staleTimeMs. */
  force?: boolean;
  /** Duration in ms for which cached data is considered fresh (skip network call). Default: 30s. */
  staleTimeMs?: number;
}

const MAX_CACHE_ENTRIES = 160;
const DEFAULT_STALE_TIME_MS = 30_000;
const DEFAULT_MAX_AGE_MS = 10 * 60_000;

const cache = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();
let cacheGeneration = 0;

const pruneCache = () => {
  if (cache.size <= MAX_CACHE_ENTRIES) return;
  const oldest = [...cache.entries()].sort((left, right) => left[1].lastAccess - right[1].lastAccess);
  for (const [key] of oldest) {
    if (cache.size <= MAX_CACHE_ENTRIES) break;
    cache.delete(key);
  }
};

export const getCachedQuery = <T>(key: string, maxAgeMs = DEFAULT_MAX_AGE_MS): T | undefined => {
  const entry = cache.get(key);
  if (!entry) return undefined;
  const now = Date.now();
  if (now - entry.fetchedAt > maxAgeMs) {
    cache.delete(key);
    return undefined;
  }
  entry.lastAccess = now;
  cache.delete(key);
  cache.set(key, entry);
  return entry.data as T;
};

export const getCachedQueryAge = (key: string): number | null => {
  const entry = cache.get(key);
  if (!entry) return null;
  return Math.max(0, Date.now() - entry.fetchedAt);
};

export const setCachedQuery = <T>(key: string, data: T): T => {
  const now = Date.now();
  cache.delete(key);
  cache.set(key, { data, fetchedAt: now, lastAccess: now });
  pruneCache();
  return data;
};

/**
 * Stale-while-revalidate query loader with in-flight request deduplication
 * and session-generation safety (results from before clearQueryCache are never persisted).
 */
export const fetchWithCache = async <T>(
  key: string,
  fetcher: () => Promise<T>,
  options: FetchCacheOptions = {},
): Promise<T> => {
  const staleTimeMs = options.staleTimeMs ?? DEFAULT_STALE_TIME_MS;
  const force = options.force === true;

  if (!force) {
    const existing = cache.get(key);
    if (existing && Date.now() - existing.fetchedAt < staleTimeMs) {
      existing.lastAccess = Date.now();
      return existing.data as T;
    }
    const pending = inFlight.get(key);
    if (pending) return pending as Promise<T>;
  }

  const generation = cacheGeneration;
  const promise = (async () => {
    const data = await fetcher();
    if (generation === cacheGeneration) {
      setCachedQuery(key, data);
    }
    return data;
  })();

  inFlight.set(key, promise);
  try {
    return await promise;
  } finally {
    if (inFlight.get(key) === promise) {
      inFlight.delete(key);
    }
  }
};

export const invalidateQueryCache = (matcher: string | ((key: string) => boolean)) => {
  const predicate = typeof matcher === 'string'
    ? (key: string) => key.startsWith(matcher)
    : matcher;
  for (const key of [...cache.keys()]) {
    if (predicate(key)) cache.delete(key);
  }
  for (const key of [...inFlight.keys()]) {
    if (predicate(key)) inFlight.delete(key);
  }
};

export const clearQueryCache = () => {
  cacheGeneration += 1;
  cache.clear();
  inFlight.clear();
};

export const todoSummaryCacheKey = (input: {
  isAdmin: boolean;
  isManager?: boolean;
  profileId: string;
  storeId?: string;
  storeIds?: string[];
}) => `todo-summary:${input.profileId}:${input.isAdmin ? 'admin' : input.isManager ? 'manager' : 'staff'}:${input.storeId ?? 'none'}:${(input.storeIds ?? []).slice().sort().join(',')}`;

export const getQueryCacheStats = () => ({
  entries: cache.size,
  inFlight: inFlight.size,
});
