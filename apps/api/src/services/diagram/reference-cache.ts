import { inArray } from 'drizzle-orm';
import type { CentreonConfig } from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import { centreonStatusCache, cmdbRelations } from '../../db/schema.js';
import { buildCentreonCacheIndex, type CentreonCacheIndex } from './matching.js';
import { buildRelationAdjacency, type RelationAdjacencyIndex } from './scope.js';

/**
 * Shares the expensive read-only lookup indexes (Centreon status cache and CMDB relation
 * adjacency) between concurrent diagram and health requests. Entries are dropped on every
 * health cache invalidation (local or notified by another instance) and after a short TTL.
 */
const REFERENCE_CACHE_TTL_MS = 15_000;

export class SingleEntryCache<T> {
  private entry: { key: string; expiresAt: number; value: Promise<T> } | null = null;

  get(key: string, load: () => Promise<T>): Promise<T> {
    const now = Date.now();
    if (this.entry && this.entry.key === key && this.entry.expiresAt > now) {
      return this.entry.value;
    }
    const entry = { key, expiresAt: now + REFERENCE_CACHE_TTL_MS, value: load() };
    this.entry = entry;
    entry.value.catch(() => {
      if (this.entry === entry) this.entry = null;
    });
    return entry.value;
  }

  clear(): void {
    this.entry = null;
  }
}

/** Bounded per-key variant of {@link SingleEntryCache} (oldest key evicted first). */
export class KeyedCache<T> {
  private readonly entries = new Map<string, { expiresAt: number; value: Promise<T> }>();

  constructor(private readonly maxEntries: number) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = this.entries.get(key);
    if (hit && hit.expiresAt > now) return hit.value;
    this.entries.delete(key);
    const entry = { expiresAt: now + REFERENCE_CACHE_TTL_MS, value: load() };
    this.entries.set(key, entry);
    if (this.entries.size > this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value!);
    }
    entry.value.catch(() => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    return entry.value;
  }

  clear(): void {
    this.entries.clear();
  }
}

const centreonIndexCache = new SingleEntryCache<CentreonCacheIndex>();
const relationAdjacencyCache = new SingleEntryCache<RelationAdjacencyIndex>();
const invalidationListeners = new Set<() => void>();

/** Registers a cache that must be dropped together with the diagram reference indexes. */
export function onDiagramReferenceCacheClear(listener: () => void): void {
  invalidationListeners.add(listener);
}

export function clearDiagramReferenceCache(): void {
  centreonIndexCache.clear();
  relationAdjacencyCache.clear();
  for (const listener of invalidationListeners) listener();
}

export function getCentreonCacheIndex(
  autoMatch: CentreonConfig['autoMatch'],
): Promise<CentreonCacheIndex> {
  return centreonIndexCache.get(JSON.stringify(autoMatch), async () =>
    buildCentreonCacheIndex(await getDb().select().from(centreonStatusCache), autoMatch),
  );
}

export function getRelationAdjacency(relationTypes: string[]): Promise<RelationAdjacencyIndex> {
  const sorted = [...new Set(relationTypes)].sort();
  return relationAdjacencyCache.get(JSON.stringify(sorted), async () =>
    buildRelationAdjacency(
      sorted.length > 0
        ? await getDb()
            .select()
            .from(cmdbRelations)
            .where(inArray(cmdbRelations.relationType, sorted))
        : [],
    ),
  );
}
