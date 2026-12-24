import { recordAudit } from '../audit.service.js';
import { dispatchAdminAlert } from '../notification.service.js';
import { createDatabaseSnapshot } from './snapshots.js';
import type { SnapshotSummary } from './payload.js';

/** Scheduled snapshots have no user behind them, so success and failure are audited here. */
export async function runScheduledSnapshot(): Promise<SnapshotSummary> {
  try {
    const snap = await createDatabaseSnapshot({ trigger: 'scheduled' });
    await recordAudit({
      action: 'db.snapshot_created',
      targetType: 'db_snapshot',
      targetId: snap.id,
      metadata: {
        trigger: 'scheduled',
        label: snap.label,
        includeSecrets: snap.includeSecrets,
        sizeBytes: snap.sizeBytes,
      },
    });
    return snap;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Snapshot failed';
    await recordAudit({
      action: 'db.snapshot_failed',
      targetType: 'db_snapshot',
      metadata: { trigger: 'scheduled', error: message },
    }).catch(() => undefined);
    await dispatchAdminAlert({
      title: 'Scheduled database snapshot failed',
      body: `The scheduled database snapshot could not be created: ${message}`,
      metadata: { trigger: 'scheduled' },
    }).catch(() => undefined);
    throw err;
  }
}
