import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { getDb } from '../../db/client.js';
import { cmdbSyncRuns } from '../../db/schema.js';

export interface SyncProgressDetails {
  phase:
    | 'starting'
    | 'servicenow_catalog'
    | 'servicenow_graphs'
    | 'centreon_hosts'
    | 'completed'
    | 'failed';
  percent: number;
  currentStep?: string;
  currentItem?: string;
  snowAppsTotal: number;
  snowAppsDone: number;
  snowItemsUpserted: number;
  snowRelationsUpserted: number;
  centreonHostsTotal: number;
  centreonHostsDone: number;
  centreonServicesCount: number;
  warnings: string[];
  durationMs?: number;
}

export const SYNC_DEDUPE_WINDOW_MS = 10 * 60 * 1000;

export function createInitialSyncDetails(
  phase: SyncProgressDetails['phase'],
  percent: number,
  currentStep: string,
): SyncProgressDetails {
  return {
    phase,
    percent,
    currentStep,
    snowAppsTotal: 0,
    snowAppsDone: 0,
    snowItemsUpserted: 0,
    snowRelationsUpserted: 0,
    centreonHostsTotal: 0,
    centreonHostsDone: 0,
    centreonServicesCount: 0,
    warnings: [],
  };
}

export async function updateRunProgress(
  runId: string,
  details: SyncProgressDetails,
  itemCount: number,
  extra?: { status?: string; errorMessage?: string | null; finishedAt?: Date | null },
): Promise<void> {
  const db = getDb();
  await db
    .update(cmdbSyncRuns)
    .set({
      detailsJson: details,
      itemCount,
      ...(extra?.status !== undefined ? { status: extra.status } : {}),
      ...(extra?.errorMessage !== undefined ? { errorMessage: extra.errorMessage } : {}),
      ...(extra?.finishedAt !== undefined ? { finishedAt: extra.finishedAt } : {}),
    })
    .where(eq(cmdbSyncRuns.id, runId));
}

export async function pruneOldSyncRuns(keepLatest = 200): Promise<void> {
  const db = getDb();
  await db.execute(sql`
    DELETE FROM cmdb_sync_runs
    WHERE id IN (
      SELECT id FROM cmdb_sync_runs
      ORDER BY started_at DESC
      OFFSET ${keepLatest}
    )
  `);
}

export async function getLastSyncRunStart(scope: string): Promise<Date | null> {
  const [run] = await getDb()
    .select({ startedAt: cmdbSyncRuns.startedAt })
    .from(cmdbSyncRuns)
    .where(eq(cmdbSyncRuns.scope, scope))
    .orderBy(desc(cmdbSyncRuns.startedAt))
    .limit(1);
  return run?.startedAt ?? null;
}

export async function hasActiveSyncRun(scopes: string[]): Promise<boolean> {
  if (scopes.length === 0) return false;
  const db = getDb();
  const cutoff = new Date(Date.now() - SYNC_DEDUPE_WINDOW_MS);
  const rows = await db
    .select({ id: cmdbSyncRuns.id })
    .from(cmdbSyncRuns)
    .where(
      and(
        inArray(cmdbSyncRuns.scope, scopes),
        eq(cmdbSyncRuns.status, 'running'),
        gt(cmdbSyncRuns.startedAt, cutoff),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
