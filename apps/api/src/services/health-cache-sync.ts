import crypto from 'node:crypto';
import pg from 'pg';
import { getEnv } from '../config.js';
import { getPool } from '../db/client.js';
import {
  clearLocalHealthSummaryCache,
  setHealthCacheInvalidationPublisher,
} from './diagram/health-batch.js';

const CHANNEL = 'snowbam_health_cache';
const RECONNECT_DELAY_MS = 5_000;

interface LoggerLike {
  warn: (obj: Record<string, unknown>, msg: string) => void;
}

/**
 * Propagates health cache invalidations between instances with LISTEN/NOTIFY.
 * While the listener is disconnected, the short cache TTL still bounds staleness.
 */
export function startHealthCacheSync(logger: LoggerLike): () => Promise<void> {
  const instanceId = crypto.randomUUID();
  let client: pg.Client | null = null;
  let retryTimer: NodeJS.Timeout | null = null;
  let stopped = false;

  const scheduleReconnect = (failed: pg.Client, err?: Error) => {
    if (stopped || client !== failed) return;
    client = null;
    logger.warn({ err }, 'Health cache listener disconnected; reconnecting');
    failed.end().catch(() => {});
    retryTimer = setTimeout(connect, RECONNECT_DELAY_MS);
    retryTimer.unref();
  };

  function connect() {
    if (stopped) return;
    const next = new pg.Client({ connectionString: getEnv().DATABASE_URL, keepAlive: true });
    client = next;
    next.on('error', (err) => scheduleReconnect(next, err));
    next.on('end', () => scheduleReconnect(next));
    next.on('notification', ({ payload }) => {
      if (payload !== instanceId) clearLocalHealthSummaryCache();
    });
    next
      .connect()
      .then(() => next.query(`LISTEN ${CHANNEL}`))
      .then(clearLocalHealthSummaryCache)
      .catch((err: Error) => scheduleReconnect(next, err));
  }

  connect();
  setHealthCacheInvalidationPublisher(() => {
    getPool()
      .query('SELECT pg_notify($1, $2)', [CHANNEL, instanceId])
      .catch((err: Error) => logger.warn({ err }, 'Failed to publish health cache invalidation'));
  });

  return async () => {
    stopped = true;
    setHealthCacheInvalidationPublisher(null);
    if (retryTimer) clearTimeout(retryTimer);
    await client?.end().catch(() => {});
  };
}
