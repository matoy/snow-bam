import { desc, eq, sql } from 'drizzle-orm';
import { getDb } from '../../db/client.js';
import { dbSnapshots } from '../../db/schema.js';
import { getDbSnapshotConfig } from '../settings.service.js';
import { recordAudit } from '../audit.service.js';
import { exportDatabaseBackup } from './export.js';
import { copySnapshotOffsite } from './offsite.js';
import {
  gunzipAsync,
  gzipAsync,
  MAX_BACKUP_DECOMPRESSED_BYTES,
  validateBackupOrThrow,
  type SnapshotSummary,
  type ValidatedBackupPayload,
} from './payload.js';

const SNAPSHOT_SIZE_WARNING_BYTES = 25 * 1024 * 1024; // 25 MiB compressed

export async function pruneOldSnapshots(
  trigger: 'manual' | 'scheduled' | 'pre_import',
  maxSnapshots: number,
): Promise<void> {
  const keep = Math.max(1, Math.min(50, Math.floor(maxSnapshots)));
  const db = getDb();
  await db.execute(sql`
    DELETE FROM db_snapshots
    WHERE id IN (
      SELECT id FROM db_snapshots
      WHERE trigger = ${trigger}
      ORDER BY created_at DESC
      OFFSET ${keep}
    )
  `);
}

export async function createDatabaseSnapshot(options: {
  label?: string;
  trigger: 'manual' | 'scheduled' | 'pre_import';
  includeSecrets?: boolean;
  actorEmail?: string | null;
}): Promise<SnapshotSummary> {
  const cfg = await getDbSnapshotConfig();
  const includeSecrets = options.includeSecrets ?? cfg.includeSecrets;
  const backup = await exportDatabaseBackup(includeSecrets);
  const rawJson = JSON.stringify(backup);
  const compressed = await gzipAsync(Buffer.from(rawJson, 'utf8'));
  const label =
    options.label?.trim() ||
    `${options.trigger === 'scheduled' ? 'Scheduled' : options.trigger === 'pre_import' ? 'Pre-import safety' : 'Manual'} snapshot (${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC)`;

  const db = getDb();
  const [created] = await db
    .insert(dbSnapshots)
    .values({
      label,
      trigger: options.trigger,
      includeSecrets,
      sizeBytes: compressed.length,
      rowCounts: backup.rowCounts,
      payloadGzipBase64: compressed.toString('base64'),
      createdByEmail: options.actorEmail ?? null,
    })
    .returning({
      id: dbSnapshots.id,
      label: dbSnapshots.label,
      trigger: dbSnapshots.trigger,
      includeSecrets: dbSnapshots.includeSecrets,
      sizeBytes: dbSnapshots.sizeBytes,
      rowCounts: dbSnapshots.rowCounts,
      createdByEmail: dbSnapshots.createdByEmail,
      createdAt: dbSnapshots.createdAt,
    });

  if (!created) throw new Error('Failed to create database snapshot');
  if (compressed.length >= SNAPSHOT_SIZE_WARNING_BYTES) {
    console.warn(
      `Database snapshot ${created.id} is large (${(compressed.length / (1024 * 1024)).toFixed(1)} MiB compressed). Consider streaming export and bytea storage.`,
    );
    await recordAudit({
      action: 'db.snapshot_size_warning',
      targetType: 'db_snapshot',
      targetId: created.id,
      metadata: {
        sizeBytes: compressed.length,
        warningThresholdBytes: SNAPSHOT_SIZE_WARNING_BYTES,
      },
    }).catch(() => undefined);
  }
  await pruneOldSnapshots(options.trigger, cfg.maxSnapshots);
  await copySnapshotOffsite({
    id: created.id,
    trigger: created.trigger,
    createdAt: created.createdAt,
    gzip: compressed,
  });

  return {
    id: created.id,
    label: created.label,
    trigger: created.trigger,
    includeSecrets: created.includeSecrets,
    sizeBytes: created.sizeBytes,
    rowCounts: (created.rowCounts as Record<string, number>) ?? {},
    createdByEmail: created.createdByEmail,
    createdAt: created.createdAt.toISOString(),
  };
}

export async function getLastScheduledSnapshotDate(): Promise<Date | null> {
  const [row] = await getDb()
    .select({ createdAt: dbSnapshots.createdAt })
    .from(dbSnapshots)
    .where(eq(dbSnapshots.trigger, 'scheduled'))
    .orderBy(desc(dbSnapshots.createdAt))
    .limit(1);
  return row?.createdAt ?? null;
}

export async function listDatabaseSnapshots(): Promise<SnapshotSummary[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: dbSnapshots.id,
      label: dbSnapshots.label,
      trigger: dbSnapshots.trigger,
      includeSecrets: dbSnapshots.includeSecrets,
      sizeBytes: dbSnapshots.sizeBytes,
      rowCounts: dbSnapshots.rowCounts,
      createdByEmail: dbSnapshots.createdByEmail,
      createdAt: dbSnapshots.createdAt,
    })
    .from(dbSnapshots)
    .orderBy(desc(dbSnapshots.createdAt))
    .limit(100);

  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    trigger: r.trigger,
    includeSecrets: r.includeSecrets,
    sizeBytes: r.sizeBytes,
    rowCounts: (r.rowCounts as Record<string, number>) ?? {},
    createdByEmail: r.createdByEmail,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getDatabaseSnapshotGzipBuffer(
  id: string,
): Promise<{ label: string; buffer: Buffer } | null> {
  const db = getDb();
  const [row] = await db
    .select({ label: dbSnapshots.label, payloadGzipBase64: dbSnapshots.payloadGzipBase64 })
    .from(dbSnapshots)
    .where(eq(dbSnapshots.id, id))
    .limit(1);
  if (!row) return null;
  return {
    label: row.label,
    buffer: Buffer.from(row.payloadGzipBase64, 'base64'),
  };
}

export async function getDatabaseSnapshotPayload(
  id: string,
): Promise<{ label: string; backup: ValidatedBackupPayload } | null> {
  const db = getDb();
  const [row] = await db.select().from(dbSnapshots).where(eq(dbSnapshots.id, id)).limit(1);
  if (!row) return null;
  const jsonBuf = await gunzipAsync(Buffer.from(row.payloadGzipBase64, 'base64'), {
    maxOutputLength: MAX_BACKUP_DECOMPRESSED_BYTES,
  });
  const parsed = JSON.parse(jsonBuf.toString('utf8')) as unknown;
  const backup = validateBackupOrThrow(parsed);
  return { label: row.label, backup };
}

export async function deleteDatabaseSnapshot(id: string): Promise<boolean> {
  const db = getDb();
  const deleted = await db
    .delete(dbSnapshots)
    .where(eq(dbSnapshots.id, id))
    .returning({ id: dbSnapshots.id });
  return deleted.length > 0;
}
