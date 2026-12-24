import crypto from 'node:crypto';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { desc, eq, notLike, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { AuthUser } from '@snow-bam/shared';
import { getDb, type AppDb } from '../db/client.js';
import {
  appSettings,
  auditLogs,
  cmdbItems,
  cmdbRelations,
  componentCentreonBindings,
  dbSnapshots,
  diagramAnnotations,
  diagramEdges,
  diagramNodes,
  diagramRedundancyGroups,
  domainApplications,
  domainMemberships,
  domains,
  downtimeExecutions,
  environmentDiagrams,
  notifications,
  teamApplications,
  teamMemberships,
  teams,
  userSessions,
  users,
} from '../db/schema.js';
import { getDbSnapshotConfig } from './settings.service.js';
import { invalidateHealthSummaryCache } from './diagram.service.js';
import { rescheduleBackgroundSchedulers } from './scheduler.service.js';

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

export const MAX_BACKUP_DECOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MiB zip-bomb guard

const TableRowsSchema = z.array(z.record(z.string(), z.unknown()));

export const DatabaseBackupTablesSchema = z.object({
  users: TableRowsSchema,
  app_settings: TableRowsSchema,
  domains: TableRowsSchema,
  domain_memberships: TableRowsSchema,
  teams: TableRowsSchema,
  team_memberships: TableRowsSchema,
  cmdb_items: TableRowsSchema,
  cmdb_relations: TableRowsSchema,
  domain_applications: TableRowsSchema,
  team_applications: TableRowsSchema,
  environment_diagrams: TableRowsSchema,
  diagram_redundancy_groups: TableRowsSchema,
  diagram_nodes: TableRowsSchema,
  component_centreon_bindings: TableRowsSchema,
  diagram_edges: TableRowsSchema,
  diagram_annotations: TableRowsSchema,
  downtime_executions: TableRowsSchema,
  // Absent from backups made before these tables were included. Do not default them here:
  // the checksum covers the parsed tables exactly as they were exported.
  audit_logs: TableRowsSchema.optional(),
  notifications: TableRowsSchema.optional(),
});

export const DatabaseBackupPayloadSchema = z.object({
  format: z.literal('snow-bam-backup'),
  version: z.literal(1),
  exportedAt: z.string().min(1),
  includeSecrets: z.boolean(),
  checksumSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  rowCounts: z.record(z.string(), z.number().int().nonnegative()).optional(),
  tables: DatabaseBackupTablesSchema,
});

export type DatabaseBackupTables = z.infer<typeof DatabaseBackupTablesSchema>;

export interface DatabaseBackupPayload {
  format: 'snow-bam-backup';
  version: 1;
  exportedAt: string;
  includeSecrets: boolean;
  checksumSha256: string;
  rowCounts: Record<string, number>;
  tables: DatabaseBackupTables;
}

type ValidatedBackupPayload = z.infer<typeof DatabaseBackupPayloadSchema>;

export interface DatabaseBackupTableDiff {
  table: keyof DatabaseBackupTables;
  currentRows: number;
  backupRows: number;
  delta: number;
}

export interface DatabaseBackupPreviewWarning {
  code: 'secrets_excluded' | 'admin_preserved' | 'cmdb_drop';
  message: string;
}

export interface DatabaseBackupPreview {
  schemaVersion: 1;
  exportedAt: string;
  includeSecrets: boolean;
  checksumVerified: boolean;
  tables: DatabaseBackupTableDiff[];
  warnings: DatabaseBackupPreviewWarning[];
}

export interface SnapshotSummary {
  id: string;
  label: string;
  trigger: string;
  includeSecrets: boolean;
  sizeBytes: number;
  rowCounts: Record<string, number>;
  createdByEmail: string | null;
  createdAt: string;
}

const TIMESTAMP_KEYS = new Set([
  'createdAt',
  'updatedAt',
  'lastLoginAt',
  'lastSyncedAt',
  'lastCmdbSyncAt',
  'lastCentreonSyncAt',
  'startTime',
  'endTime',
  'readAt',
]);

function reviveDates<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const key of Object.keys(out)) {
    const val = out[key];
    if (TIMESTAMP_KEYS.has(key) && typeof val === 'string') {
      const parsed = new Date(val);
      if (!Number.isNaN(parsed.getTime())) out[key] = parsed;
    }
  }
  return out as T;
}

export function computeBackupChecksum(tables: DatabaseBackupTables): string {
  return crypto.createHash('sha256').update(JSON.stringify(tables), 'utf8').digest('hex');
}

function validateBackupOrThrow(raw: unknown): ValidatedBackupPayload {
  const parsed = DatabaseBackupPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const where = firstIssue ? ` (${firstIssue.path.join('.')}: ${firstIssue.message})` : '';
    throw new Error(`Invalid backup format (expected snow-bam-backup v1)${where}.`);
  }
  if (parsed.data.checksumSha256) {
    const actual = computeBackupChecksum(parsed.data.tables);
    if (actual !== parsed.data.checksumSha256) {
      throw new Error('Backup integrity check failed (SHA-256 checksum mismatch).');
    }
  }
  return parsed.data;
}

/**
 * Exports all persistent business, governance, modeling, CMDB, and configuration data.
 * Ephemeral tables (sessions, OIDC states, Centreon cache, sync logs) are intentionally excluded.
 */
export async function exportDatabaseBackup(
  includeSecrets: boolean,
): Promise<DatabaseBackupPayload> {
  const db = getDb();
  const [
    userRows,
    settingRows,
    domainRows,
    domainMemberRows,
    teamRows,
    teamMemberRows,
    cmdbItemRows,
    cmdbRelRows,
    domAppRows,
    teamAppRows,
    envDiagRows,
    groupRows,
    nodeRows,
    bindingRows,
    edgeRows,
    annotationRows,
    downtimeRows,
    auditRows,
    notificationRows,
  ] = await Promise.all([
    db.select().from(users),
    includeSecrets
      ? db.select().from(appSettings)
      : db.select().from(appSettings).where(notLike(appSettings.key, 'secret.%')),
    db.select().from(domains),
    db.select().from(domainMemberships),
    db.select().from(teams),
    db.select().from(teamMemberships),
    db.select().from(cmdbItems),
    db.select().from(cmdbRelations),
    db.select().from(domainApplications),
    db.select().from(teamApplications),
    db.select().from(environmentDiagrams),
    db.select().from(diagramRedundancyGroups),
    db.select().from(diagramNodes),
    db.select().from(componentCentreonBindings),
    db.select().from(diagramEdges),
    db.select().from(diagramAnnotations),
    db.select().from(downtimeExecutions),
    db.select().from(auditLogs),
    db.select().from(notifications),
  ]);

  const tables: DatabaseBackupTables = {
    users: userRows,
    app_settings: settingRows,
    domains: domainRows,
    domain_memberships: domainMemberRows,
    teams: teamRows,
    team_memberships: teamMemberRows,
    cmdb_items: cmdbItemRows,
    cmdb_relations: cmdbRelRows,
    domain_applications: domAppRows,
    team_applications: teamAppRows,
    environment_diagrams: envDiagRows,
    diagram_redundancy_groups: groupRows,
    diagram_nodes: nodeRows,
    component_centreon_bindings: bindingRows,
    diagram_edges: edgeRows,
    diagram_annotations: annotationRows,
    downtime_executions: downtimeRows,
    audit_logs: auditRows,
    notifications: notificationRows,
  };

  const rowCounts: Record<string, number> = {};
  for (const [key, list] of Object.entries(tables)) {
    rowCounts[key] = list.length;
  }

  return {
    format: 'snow-bam-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    includeSecrets,
    checksumSha256: computeBackupChecksum(tables),
    rowCounts,
    tables,
  };
}

async function pruneOldSnapshots(maxSnapshots: number): Promise<void> {
  const keep = Math.max(1, Math.min(50, Math.floor(maxSnapshots)));
  const db = getDb();
  await db.execute(sql`
    DELETE FROM db_snapshots
    WHERE id IN (
      SELECT id FROM db_snapshots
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
  await pruneOldSnapshots(cfg.maxSnapshots);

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

export async function exportDatabaseBackupGzip(
  includeSecrets: boolean,
): Promise<{ buffer: Buffer; rowCounts: Record<string, number>; checksumSha256: string }> {
  const backup = await exportDatabaseBackup(includeSecrets);
  const buffer = await gzipAsync(Buffer.from(JSON.stringify(backup), 'utf8'));
  return { buffer, rowCounts: backup.rowCounts, checksumSha256: backup.checksumSha256 };
}

export async function parseDatabaseBackupInput(raw: unknown): Promise<unknown> {
  if (Buffer.isBuffer(raw)) {
    const isGzip = raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b;
    const textBuf = isGzip
      ? await gunzipAsync(raw, { maxOutputLength: MAX_BACKUP_DECOMPRESSED_BYTES })
      : raw;
    if (textBuf.length > MAX_BACKUP_DECOMPRESSED_BYTES) {
      throw new Error('Backup payload exceeds maximum allowed size (100 MiB).');
    }
    return JSON.parse(textBuf.toString('utf8')) as unknown;
  }
  return raw;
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

type DbTransaction = Parameters<Parameters<AppDb['transaction']>[0]>[0];

async function insertChunked<TTable extends PgTable>(
  tx: DbTransaction,
  table: TTable,
  rows: Array<Record<string, unknown>>,
  options: { skipExisting?: boolean } = {},
): Promise<void> {
  if (rows.length === 0) return;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200).map((r) => reviveDates(r)) as Array<
      TTable['$inferInsert']
    >;
    const insert = tx.insert(table).values(chunk);
    await (options.skipExisting ? insert.onConflictDoNothing() : insert);
  }
}

/** Audit entries are merged on restore: only those unknown to this database are added. */
async function countMissingAuditLogs(rows: Array<Record<string, unknown>>): Promise<number> {
  if (rows.length === 0) return 0;
  const ids = JSON.stringify(rows.map((row) => row.id));
  const { rows: result } = await getDb().execute<{ missing: number }>(sql`
    SELECT count(*)::int AS missing
    FROM jsonb_array_elements_text(${ids}::jsonb) AS backup(id)
    WHERE NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.id = backup.id::uuid)
  `);
  return result[0]?.missing ?? 0;
}

export async function previewDatabaseBackup(
  rawBackup: unknown,
  actor?: AuthUser | null,
): Promise<DatabaseBackupPreview> {
  const backup = validateBackupOrThrow(rawBackup);
  const db = getDb();

  const tableEntries: Array<[keyof DatabaseBackupTables, PgTable]> = [
    ['users', users],
    ['app_settings', appSettings],
    ['domains', domains],
    ['domain_memberships', domainMemberships],
    ['teams', teams],
    ['team_memberships', teamMemberships],
    ['cmdb_items', cmdbItems],
    ['cmdb_relations', cmdbRelations],
    ['domain_applications', domainApplications],
    ['team_applications', teamApplications],
    ['environment_diagrams', environmentDiagrams],
    ['diagram_redundancy_groups', diagramRedundancyGroups],
    ['diagram_nodes', diagramNodes],
    ['component_centreon_bindings', componentCentreonBindings],
    ['diagram_edges', diagramEdges],
    ['diagram_annotations', diagramAnnotations],
    ['downtime_executions', downtimeExecutions],
    ['audit_logs', auditLogs],
    ['notifications', notifications],
  ];

  const countResults = await Promise.all(
    tableEntries.map(async ([, table]) => {
      const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(table);
      return Number(row?.count ?? 0);
    }),
  );

  const missingAuditLogs = await countMissingAuditLogs(backup.tables.audit_logs ?? []);
  const tables: DatabaseBackupTableDiff[] = tableEntries.map(([key], idx) => {
    const currentRows = countResults[idx] ?? 0;
    const backupRows = backup.tables[key]?.length ?? 0;
    return {
      table: key,
      currentRows,
      backupRows,
      delta: key === 'audit_logs' ? missingAuditLogs : backupRows - currentRows,
    };
  });

  const warnings: DatabaseBackupPreviewWarning[] = [];
  if (!backup.includeSecrets) {
    warnings.push({
      code: 'secrets_excluded',
      message:
        'This backup does not include encrypted connector/OIDC secrets; existing secrets will be kept.',
    });
  }
  if (actor) {
    const hasActor = backup.tables.users.some(
      (u) =>
        String(u.id) === actor.id ||
        String(u.email ?? '').toLowerCase() === actor.email.toLowerCase(),
    );
    if (!hasActor) {
      warnings.push({
        code: 'admin_preserved',
        message:
          'Your current administrator account is absent from this backup and will be preserved along with your active session.',
      });
    }
  }
  const cmdbDiff = tables.find((t) => t.table === 'cmdb_items');
  if (
    cmdbDiff &&
    cmdbDiff.currentRows > 0 &&
    (cmdbDiff.backupRows === 0 || cmdbDiff.backupRows < cmdbDiff.currentRows * 0.5)
  ) {
    warnings.push({
      code: 'cmdb_drop',
      message: `CMDB items will drop from ${cmdbDiff.currentRows} to ${cmdbDiff.backupRows}.`,
    });
  }

  return {
    schemaVersion: backup.version,
    exportedAt: backup.exportedAt,
    includeSecrets: backup.includeSecrets,
    checksumVerified: true,
    tables,
    warnings,
  };
}

/**
 * Restores a validated backup inside a single atomic PostgreSQL transaction.
 * Automatically captures a pre-import safety snapshot and preserves the acting Global Admin
 * row (and existing encrypted secrets if the backup excludes secrets).
 */
export async function importDatabaseBackup(
  rawBackup: unknown,
  actor: AuthUser,
): Promise<{ rowCounts: Record<string, number>; safetySnapshotId: string | null }> {
  const backup = validateBackupOrThrow(rawBackup);

  let safetySnapshotId: string | null = null;
  try {
    const snap = await createDatabaseSnapshot({
      trigger: 'pre_import',
      includeSecrets: true,
      actorEmail: actor.email,
    });
    safetySnapshotId = snap.id;
  } catch {
    // Allow restore even if creating the safety snapshot fails on a fresh DB
  }

  const db = getDb();
  const addedAuditLogs = await countMissingAuditLogs(backup.tables.audit_logs ?? []);

  const [existingAdmin] = await db.select().from(users).where(eq(users.id, actor.id)).limit(1);
  const existingAdminSessions = await db
    .select()
    .from(userSessions)
    .where(eq(userSessions.userId, actor.id));
  const existingSecrets = backup.includeSecrets
    ? []
    : await db
        .select()
        .from(appSettings)
        .where(sql`${appSettings.key} LIKE 'secret.%'`);

  await db.transaction(async (tx) => {
    // Deleting users clears audit_logs.actor_user_id, so remember the links to put them back
    await tx.execute(sql`
      CREATE TEMP TABLE restored_audit_actors ON COMMIT DROP AS
      SELECT id, actor_user_id FROM audit_logs WHERE actor_user_id IS NOT NULL
    `);

    // Delete in reverse FK dependency order
    await tx.delete(downtimeExecutions);
    await tx.delete(diagramAnnotations);
    await tx.delete(diagramEdges);
    await tx.delete(componentCentreonBindings);
    await tx.delete(diagramNodes);
    await tx.delete(diagramRedundancyGroups);
    await tx.delete(environmentDiagrams);
    await tx.delete(teamApplications);
    await tx.delete(domainApplications);
    await tx.delete(cmdbRelations);
    await tx.delete(cmdbItems);
    await tx.delete(teamMemberships);
    await tx.delete(domainMemberships);
    await tx.delete(teams);
    await tx.delete(domains);
    await tx.delete(appSettings);
    await tx.delete(users);

    // Re-insert in strict FK dependency order (fails & rolls back atomically on duplicates/FK errors)
    await insertChunked(tx, users, backup.tables.users);
    const matchedBackupAdmin = existingAdmin
      ? backup.tables.users.find(
          (u) =>
            String(u.id) === existingAdmin.id ||
            String(u.email ?? '').toLowerCase() === existingAdmin.email.toLowerCase(),
        )
      : undefined;
    if (existingAdmin && !matchedBackupAdmin) {
      await tx.insert(users).values(existingAdmin);
    }
    const restoredAdminId = matchedBackupAdmin
      ? String(matchedBackupAdmin.id)
      : (existingAdmin?.id ?? null);
    if (existingAdminSessions.length > 0 && restoredAdminId) {
      await tx.insert(userSessions).values(
        existingAdminSessions.map((s) => ({
          ...s,
          userId: restoredAdminId,
          impersonatedUserId: null,
        })),
      );
    }

    await insertChunked(tx, appSettings, backup.tables.app_settings);
    if (!backup.includeSecrets && existingSecrets.length > 0) {
      for (const s of existingSecrets) {
        await tx
          .insert(appSettings)
          .values(s)
          .onConflictDoUpdate({
            target: appSettings.key,
            set: {
              secretCiphertext: s.secretCiphertext,
              secretIv: s.secretIv,
              secretTag: s.secretTag,
              updatedAt: s.updatedAt,
            },
          });
      }
    }

    await insertChunked(tx, domains, backup.tables.domains);
    await insertChunked(tx, domainMemberships, backup.tables.domain_memberships);
    await insertChunked(tx, teams, backup.tables.teams);
    await insertChunked(tx, teamMemberships, backup.tables.team_memberships);
    await insertChunked(tx, cmdbItems, backup.tables.cmdb_items);
    await insertChunked(tx, cmdbRelations, backup.tables.cmdb_relations);
    await insertChunked(tx, domainApplications, backup.tables.domain_applications);
    await insertChunked(tx, teamApplications, backup.tables.team_applications);
    await insertChunked(tx, environmentDiagrams, backup.tables.environment_diagrams);
    await insertChunked(tx, diagramRedundancyGroups, backup.tables.diagram_redundancy_groups);
    await insertChunked(tx, diagramNodes, backup.tables.diagram_nodes);
    await insertChunked(tx, componentCentreonBindings, backup.tables.component_centreon_bindings);
    await insertChunked(tx, diagramEdges, backup.tables.diagram_edges);
    await insertChunked(tx, diagramAnnotations, backup.tables.diagram_annotations);
    await insertChunked(tx, downtimeExecutions, backup.tables.downtime_executions);

    const restoredUsers = await tx.select({ id: users.id }).from(users);
    const restoredUserIds = new Set<unknown>(restoredUsers.map((u) => u.id));
    await tx.execute(sql`
      UPDATE audit_logs a SET actor_user_id = r.actor_user_id
      FROM restored_audit_actors r JOIN users u ON u.id = r.actor_user_id
      WHERE a.id = r.id
    `);
    await insertChunked(
      tx,
      auditLogs,
      (backup.tables.audit_logs ?? []).map((row) => ({
        ...row,
        actorUserId: restoredUserIds.has(row.actorUserId) ? row.actorUserId : null,
      })),
      { skipExisting: true },
    );
    await insertChunked(
      tx,
      notifications,
      (backup.tables.notifications ?? []).filter((row) => restoredUserIds.has(row.recipientUserId)),
      { skipExisting: true },
    );
  });

  invalidateHealthSummaryCache();
  await rescheduleBackgroundSchedulers();

  const rowCounts: Record<string, number> = {};
  for (const [k, list] of Object.entries(backup.tables)) {
    rowCounts[k] = k === 'audit_logs' ? addedAuditLogs : list.length;
  }
  return { rowCounts, safetySnapshotId };
}
