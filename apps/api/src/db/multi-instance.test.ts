import crypto from 'node:crypto';
import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, like } from 'drizzle-orm';
import { resetEnvCache } from '../config.js';
import { PostgresRateLimitStore, pruneExpiredRateLimits } from '../security/rate-limit-store.js';
import { startHealthCacheSync } from '../services/health-cache-sync.js';
import * as healthBatch from '../services/diagram/health-batch.js';
import { withAdvisoryLock } from './advisory-lock.js';
import { closeDb, getDb, getPool } from './client.js';
import { runMigrations } from './migrate.js';
import { rateLimitCounters } from './schema.js';

const hasDatabase = Boolean(process.env.DATABASE_URL);

async function buildInstance(key: string) {
  const app = Fastify();
  await app.register(rateLimit, {
    global: false,
    keyGenerator: () => key,
    store: PostgresRateLimitStore,
  });
  const config = { rateLimit: { max: 2, timeWindow: 60_000 } };
  app.get('/limited', { config }, async () => 'ok');
  app.get('/other', { config }, async () => 'ok');
  return app;
}

describe.skipIf(!hasDatabase)('coordination between application instances', () => {
  const key = `test-${crypto.randomUUID()}`;

  beforeAll(async () => {
    process.env.APP_ENCRYPTION_KEY ??= '0'.repeat(64);
    process.env.SESSION_SECRET ??= 'multi-instance-test-session-secret-32-chars';
    resetEnvCache();
    await runMigrations();
  });

  afterAll(async () => {
    await getDb()
      .delete(rateLimitCounters)
      .where(like(rateLimitCounters.key, `%${key}%`));
    await closeDb();
  });

  it('shares rate limits between instances but not between routes', async () => {
    const [a, b] = await Promise.all([buildInstance(key), buildInstance(key)]);
    expect((await a.inject('/limited')).statusCode).toBe(200);
    expect((await b.inject('/limited')).statusCode).toBe(200);
    const blocked = await a.inject('/limited');
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await b.inject('/other')).statusCode).toBe(200);

    await getDb()
      .update(rateLimitCounters)
      .set({ resetAt: new Date(Date.now() - 1000) })
      .where(eq(rateLimitCounters.key, `GET /limited|${key}`));
    expect((await b.inject('/limited')).statusCode).toBe(200);
    await Promise.all([a.close(), b.close()]);
  });

  it('prunes only expired counters', async () => {
    await getDb()
      .insert(rateLimitCounters)
      .values([
        { key: `expired|${key}`, hits: 1, resetAt: new Date(Date.now() - 1000) },
        { key: `active|${key}`, hits: 1, resetAt: new Date(Date.now() + 60_000) },
      ]);
    await pruneExpiredRateLimits();
    const rows = await getDb()
      .select()
      .from(rateLimitCounters)
      .where(like(rateLimitCounters.key, `%|${key}`));
    expect(rows.map((r) => r.key)).toContain(`active|${key}`);
    expect(rows.map((r) => r.key)).not.toContain(`expired|${key}`);
  });

  it('lets a single holder run a job and frees the lock when it fails', async () => {
    const lockKey = crypto.randomInt(1_000_000);
    const outcome = await withAdvisoryLock(lockKey, () =>
      withAdvisoryLock(lockKey, async () => 'second'),
    );
    expect(outcome).toEqual({ acquired: true, result: { acquired: false } });

    await expect(
      withAdvisoryLock(lockKey, async () => {
        throw new Error('job failed');
      }),
    ).rejects.toThrow('job failed');
    expect(await withAdvisoryLock(lockKey, async () => 'again')).toEqual({
      acquired: true,
      result: 'again',
    });
  });

  it('notifies other instances when the health cache is invalidated', async () => {
    const stop = startHealthCacheSync({ warn: vi.fn() });
    const listener = await getPool().connect();
    try {
      const received = new Promise<string | undefined>((resolve) =>
        listener.once('notification', (msg) => resolve(msg.payload)),
      );
      await listener.query('LISTEN snowbam_health_cache');
      healthBatch.invalidateHealthSummaryCache();
      expect(await received).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      await listener.query('UNLISTEN *');
      listener.release();
      await stop();
    }
  });
});
