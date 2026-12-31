import { afterEach, describe, expect, it, vi } from 'vitest';
import { KeyedCache, SingleEntryCache } from './reference-cache.js';

describe('SingleEntryCache', () => {
  afterEach(() => vi.useRealTimers());

  it('shares one in-flight load between concurrent callers and reloads after clear or a key change', async () => {
    const cache = new SingleEntryCache<number>();
    const load = vi.fn(async () => load.mock.calls.length);
    const [a, b] = await Promise.all([cache.get('k', load), cache.get('k', load)]);
    expect([a, b, load.mock.calls.length]).toEqual([1, 1, 1]);

    cache.clear();
    expect(await cache.get('k', load)).toBe(2);
    expect(await cache.get('other', load)).toBe(3);
  });

  it('expires entries after the TTL and never caches a failed load', async () => {
    vi.useFakeTimers();
    const cache = new SingleEntryCache<string>();
    await expect(cache.get('k', () => Promise.reject(new Error('db down')))).rejects.toThrow();
    expect(await cache.get('k', async () => 'fresh')).toBe('fresh');
    expect(await cache.get('k', async () => 'unused')).toBe('fresh');
    vi.advanceTimersByTime(15_001);
    expect(await cache.get('k', async () => 'reloaded')).toBe('reloaded');
  });
});

describe('KeyedCache', () => {
  it('keeps one entry per key, evicts the oldest beyond the bound and drops failed loads', async () => {
    const cache = new KeyedCache<string>(2);
    await cache.get('a', async () => 'a1');
    await cache.get('b', async () => 'b1');
    expect(await cache.get('a', async () => 'a2')).toBe('a1');
    await cache.get('c', async () => 'c1');
    expect(await cache.get('a', async () => 'a3')).toBe('a3');
    await expect(cache.get('x', () => Promise.reject(new Error('boom')))).rejects.toThrow();
    expect(await cache.get('x', async () => 'x1')).toBe('x1');
    cache.clear();
    expect(await cache.get('x', async () => 'x2')).toBe('x2');
  });
});
