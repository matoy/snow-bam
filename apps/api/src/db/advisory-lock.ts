import { getPool } from './client.js';

export const ADVISORY_LOCKS = {
  migrations: 738492011,
  serviceNowSync: 738492012,
  centreonSync: 738492013,
  dbSnapshot: 738492014,
  fullSync: 738492015,
  dbRestore: 738492016,
} as const;

/**
 * Tries to acquire a session-level PostgreSQL advisory lock on a dedicated pooled client.
 * Returns an idempotent async release function if acquired, or `null` if another caller holds it.
 */
export async function tryAcquireAdvisoryLock(
  lockKey: number,
): Promise<(() => Promise<void>) | null> {
  const client = await getPool().connect();
  let connectionError: Error | undefined;
  const onError = (err: Error) => {
    connectionError = err;
  };
  client.on('error', onError);
  try {
    const { rows } = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [lockKey],
    );
    if (!rows[0]?.locked) {
      client.off('error', onError);
      client.release(connectionError);
      return null;
    }
  } catch (err) {
    client.off('error', onError);
    client.release(err instanceof Error ? err : connectionError);
    throw err;
  }

  let released = false;
  return async () => {
    if (released) return;
    released = true;
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [lockKey]).catch((err: Error) => {
        connectionError = err;
      });
    } finally {
      client.off('error', onError);
      client.release(connectionError);
    }
  };
}

/**
 * Acquires multiple session-level PostgreSQL advisory locks atomically on a single pooled client.
 * If any lock is already held, all locks acquired so far are released and `null` is returned.
 */
export async function tryAcquireAdvisoryLocks(
  lockKeys: readonly number[],
): Promise<(() => Promise<void>) | null> {
  const uniqueKeys = [...new Set(lockKeys)];
  const client = await getPool().connect();
  let connectionError: Error | undefined;
  const onError = (err: Error) => {
    connectionError = err;
  };
  client.on('error', onError);

  const acquired: number[] = [];
  const unlockAll = async () => {
    for (let i = acquired.length - 1; i >= 0; i -= 1) {
      await client.query('SELECT pg_advisory_unlock($1)', [acquired[i]]).catch((err: Error) => {
        connectionError = err;
      });
    }
  };

  try {
    for (const key of uniqueKeys) {
      const { rows } = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [key],
      );
      if (!rows[0]?.locked) {
        await unlockAll();
        client.off('error', onError);
        client.release(connectionError);
        return null;
      }
      acquired.push(key);
    }
  } catch (err) {
    await unlockAll();
    client.off('error', onError);
    client.release(err instanceof Error ? err : connectionError);
    throw err;
  }

  let released = false;
  return async () => {
    if (released) return;
    released = true;
    try {
      await unlockAll();
    } finally {
      client.off('error', onError);
      client.release(connectionError);
    }
  };
}

/**
 * Runs `task` only if no other application instance holds the lock.
 * PostgreSQL releases the lock by itself if this process or its connection dies.
 */
export async function withAdvisoryLock<T>(
  lockKey: number,
  task: () => Promise<T>,
): Promise<{ acquired: true; result: T } | { acquired: false }> {
  const client = await getPool().connect();
  let connectionError: Error | undefined;
  const onError = (err: Error) => {
    connectionError = err;
  };
  client.on('error', onError);
  try {
    const { rows } = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [lockKey],
    );
    if (!rows[0]?.locked) return { acquired: false };
    try {
      return { acquired: true, result: await task() };
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [lockKey]).catch((err: Error) => {
        connectionError = err;
      });
    }
  } finally {
    client.off('error', onError);
    client.release(connectionError);
  }
}
