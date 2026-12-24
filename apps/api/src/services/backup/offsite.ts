import { getEnv } from '../../config.js';
import { recordAudit } from '../audit.service.js';
import { dispatchAdminAlert } from '../notification.service.js';

const BLOB_API_VERSION = '2023-11-03';
const UPLOAD_TIMEOUT_MS = 120_000;

export function buildSnapshotBlobUrl(containerUrl: string, blobName: string): string {
  const url = new URL(containerUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/${encodeURIComponent(blobName)}`;
  return url.toString();
}

export function snapshotBlobName(trigger: string, createdAt: Date): string {
  const stamp = createdAt.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `snow-bam-${trigger}-${stamp}.json.gz`;
}

/**
 * Copies a snapshot to Azure Blob Storage when BACKUP_BLOB_CONTAINER_URL (container URL with a
 * SAS token allowing create/write) is set. Failures never fail the snapshot itself: they are
 * audited and reported to global administrators.
 */
export async function copySnapshotOffsite(snapshot: {
  id: string;
  trigger: string;
  createdAt: Date;
  gzip: Buffer;
}): Promise<'skipped' | 'copied' | 'failed'> {
  const containerUrl = getEnv().BACKUP_BLOB_CONTAINER_URL;
  if (!containerUrl) return 'skipped';

  const blobName = snapshotBlobName(snapshot.trigger, snapshot.createdAt);
  try {
    const resp = await fetch(buildSnapshotBlobUrl(containerUrl, blobName), {
      method: 'PUT',
      headers: {
        'x-ms-blob-type': 'BlockBlob',
        'x-ms-version': BLOB_API_VERSION,
        'Content-Type': 'application/gzip',
      },
      body: new Uint8Array(snapshot.gzip),
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`Azure Blob upload failed: HTTP ${resp.status}`);
    await recordAudit({
      action: 'db.snapshot_offsite_copied',
      targetType: 'db_snapshot',
      targetId: snapshot.id,
      metadata: { blobName, sizeBytes: snapshot.gzip.length },
    });
    return 'copied';
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Azure Blob upload failed';
    await recordAudit({
      action: 'db.snapshot_offsite_failed',
      targetType: 'db_snapshot',
      targetId: snapshot.id,
      metadata: { blobName, error: message },
    });
    await dispatchAdminAlert({
      title: 'Database snapshot off-site copy failed',
      body: `Snapshot ${snapshot.id} could not be copied to Azure Blob Storage: ${message}`,
      metadata: { snapshotId: snapshot.id, blobName },
    }).catch(() => undefined);
    return 'failed';
  }
}
