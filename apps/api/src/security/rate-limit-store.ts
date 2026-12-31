import type { FastifyRateLimitOptions, FastifyRateLimitStore } from '@fastify/rate-limit';
import type { RouteOptions } from 'fastify';
import { lte, sql } from 'drizzle-orm';
import { getDb, getPool } from '../db/client.js';
import { rateLimitCounters } from '../db/schema.js';

type IncrementCallback = (error: Error | null, result?: { current: number; ttl: number }) => void;

const INCREMENT_SQL = `
  INSERT INTO rate_limit_counters AS c (key, hits, reset_at)
  VALUES ($1, 1, now() + $2 * interval '1 millisecond')
  ON CONFLICT (key) DO UPDATE SET
    hits = CASE WHEN c.reset_at <= now() THEN 1 ELSE c.hits + 1 END,
    reset_at = CASE WHEN c.reset_at <= now() THEN excluded.reset_at ELSE c.reset_at END
  RETURNING hits, CEIL(EXTRACT(EPOCH FROM (reset_at - now())) * 1000)::float8 AS ttl
`;

/** Fixed-window counters kept in PostgreSQL so every application instance enforces the same limit. */
export class PostgresRateLimitStore implements FastifyRateLimitStore {
  constructor(
    _options: FastifyRateLimitOptions,
    private readonly scope = 'global',
  ) {}

  incr(key: string, callback: IncrementCallback, timeWindow: number): void {
    getPool()
      .query<{ hits: number; ttl: number }>(INCREMENT_SQL, [`${this.scope}|${key}`, timeWindow])
      .then(
        ({ rows }) => {
          const row = rows[0]!;
          callback(null, { current: row.hits, ttl: Math.max(0, row.ttl) });
        },
        (err: unknown) => callback(err instanceof Error ? err : new Error(String(err))),
      );
  }

  child(
    options: FastifyRateLimitOptions & { routeInfo?: Partial<RouteOptions> },
  ): PostgresRateLimitStore {
    const { method, url } = options.routeInfo ?? {};
    return new PostgresRateLimitStore(options, `${String(method)} ${url}`);
  }
}

export async function pruneExpiredRateLimits(): Promise<void> {
  await getDb()
    .delete(rateLimitCounters)
    .where(lte(rateLimitCounters.resetAt, sql`now()`));
}
