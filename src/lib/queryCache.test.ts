import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearQueryCache,
  fetchWithCache,
  getCachedQuery,
  getQueryCacheStats,
  invalidateQueryCache,
  setCachedQuery,
} from './queryCache';

describe('queryCache', () => {
  beforeEach(() => {
    clearQueryCache();
    vi.useRealTimers();
  });

  it('deduplicates concurrent in-flight fetches for the same key', async () => {
    let resolveFetch!: (value: string) => void;
    const fetcher = vi.fn(() => new Promise<string>((resolve) => { resolveFetch = resolve; }));

    const first = fetchWithCache('todo-summary:u1', fetcher, { staleTimeMs: 30_000 });
    const second = fetchWithCache('todo-summary:u1', fetcher, { staleTimeMs: 30_000 });

    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveFetch('done');
    await expect(Promise.all([first, second])).resolves.toEqual(['done', 'done']);
    expect(getCachedQuery<string>('todo-summary:u1')).toBe('done');
  });

  it('serves fresh cached values without calling fetcher until stale or forced', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValueOnce({ v: 1 }).mockResolvedValueOnce({ v: 2 }).mockResolvedValueOnce({ v: 3 });

    expect(await fetchWithCache('board:s1', fetcher, { staleTimeMs: 10_000 })).toEqual({ v: 1 });
    vi.advanceTimersByTime(5_000);
    expect(await fetchWithCache('board:s1', fetcher, { staleTimeMs: 10_000 })).toEqual({ v: 1 });
    expect(fetcher).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(6_000);
    expect(await fetchWithCache('board:s1', fetcher, { staleTimeMs: 10_000 })).toEqual({ v: 2 });
    expect(fetcher).toHaveBeenCalledTimes(2);

    expect(await fetchWithCache('board:s1', fetcher, { force: true, staleTimeMs: 10_000 })).toEqual({ v: 3 });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('discards stale in-flight results after clearQueryCache (account/store switch isolation)', async () => {
    let resolveOld!: (value: string) => void;
    const oldPromise = fetchWithCache('notices:user-a', () => new Promise<string>((resolve) => { resolveOld = resolve; }));

    clearQueryCache();
    resolveOld('secret-user-a-data');
    await oldPromise;

    expect(getCachedQuery('notices:user-a')).toBeUndefined();
    expect(getQueryCacheStats().entries).toBe(0);
  });

  it('supports prefix invalidation without affecting unrelated keys', () => {
    setCachedQuery('todo-summary:u1', 5);
    setCachedQuery('notices:u1', ['a']);

    invalidateQueryCache('todo-summary:');

    expect(getCachedQuery('todo-summary:u1')).toBeUndefined();
    expect(getCachedQuery('notices:u1')).toEqual(['a']);
  });
});
