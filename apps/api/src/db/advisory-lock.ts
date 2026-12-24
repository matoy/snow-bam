import { getPool } from './client.js';

export const ADVISORY_LOCKS = {
  migrations: 738492011,
  serviceNowSync: 738492012,
  centreonSync: 738492013,
  dbSnapshot: 738492014,
} as const;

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
