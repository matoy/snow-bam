import zlib from 'node:zlib';
import { desc, eq, notLike, sql } from 'drizzle-orm';
import type { AuthUser } from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  appSettings,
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
  teamApplications,
  teamMemberships,
  teams,
  users,
} from '../db/schema.js';
import { getDbSnapshotConfig } from './settings.service.js';
import { invalidateHealthSummaryCache } from './diagram.service.js';
import { rescheduleBackgroundSchedulers } from './scheduler.service.js';

export interface DatabaseBackupPayload {
  format: 'snow-bam-backup';
  version: 1;
  exportedAt: string;
  includeSecrets: boolean;
  rowCounts: Record<string, number>;
  tables: {
    users: Array<Record<string, unknown>>;
    app_settings: Array<Record<string, unknown>>;
    domains: Array<Record<string, unknown>>;
    domain_memberships: Array<Record<string, unknown>>;
    teams: Array<Record<string, unknown>>;
    team_memberships: Array<Record<string, unknown>>;
    cmdb_items: Array<Record<string, unknown>>;
    cmdb_relations: Array<Record<string, unknown>>;
    domain_applications: Array<Record<string, unknown>>;
    team_applications: Array<Record<string, unknown>>;
    environment_diagrams: Array<Record<string, unknown>>;
    diagram_redundancy_groups: Array<Record<string, unknown>>;
    diagram_nodes: Array<Record<string, unknown>>;
    component_centreon_bindings: Array<Record<string, unknown>>;
    diagram_edges: Array<Record<string, unknown>>;
    diagram_annotations: Array<Record<string, unknown>>;
    downtime_executions: Array<Record<string, unknown>>;
  };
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

function isValidBackup(raw: unknown): raw is DatabaseBackupPayload {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<DatabaseBackupPayload>;
  return (
    obj.format === 'snow-bam-backup' &&
    obj.version === 1 &&
    Boolean(obj.tables && typeof obj.tables === 'object')
  );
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
  ]);

  const tables: DatabaseBackupPayload['tables'] = {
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
  const compressed = zlib.gzipSync(Buffer.from(rawJson, 'utf8'));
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
): Promise<{ buffer: Buffer; rowCounts: Record<string, number> }> {
  const backup = await exportDatabaseBackup(includeSecrets);
  const buffer = zlib.gzipSync(Buffer.from(JSON.stringify(backup), 'utf8'));
  return { buffer, rowCounts: backup.rowCounts };
}

export function parseDatabaseBackupInput(raw: unknown): unknown {
  if (Buffer.isBuffer(raw)) {
    const isGzip = raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b;
    const text = isGzip ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
    return JSON.parse(text) as unknown;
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
): Promise<{ label: string; backup: DatabaseBackupPayload } | null> {
  const db = getDb();
  const [row] = await db.select().from(dbSnapshots).where(eq(dbSnapshots.id, id)).limit(1);
  if (!row) return null;
  const jsonBuf = zlib.gunzipSync(Buffer.from(row.payloadGzipBase64, 'base64'));
  const backup = JSON.parse(jsonBuf.toString('utf8')) as DatabaseBackupPayload;
  if (!isValidBackup(backup)) throw new Error('Stored snapshot payload is invalid');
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

async function insertChunked(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  table: any,
  rows: Array<Record<string, unknown>> | undefined,
): Promise<void> {
  if (!rows || rows.length === 0) return;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200).map((r) => reviveDates(r));
    await tx.insert(table).values(chunk).onConflictDoNothing();
  }
}

/**
 * Restores a validated backup inside a single PostgreSQL transaction.
 * Automatically captures a pre-import safety snapshot and preserves the acting Global Admin
 * row (and existing encrypted secrets if the backup excludes secrets).
 */
export async function importDatabaseBackup(
  rawBackup: unknown,
  actor: AuthUser,
): Promise<{ rowCounts: Record<string, number>; safetySnapshotId: string | null }> {
  if (!isValidBackup(rawBackup)) {
    throw new Error('Invalid backup format (expected snow-bam-backup v1).');
  }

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
  const backup = rawBackup;

  const [existingAdmin] = await db.select().from(users).where(eq(users.id, actor.id)).limit(1);
  const existingSecrets = backup.includeSecrets
    ? []
    : await db
        .select()
        .from(appSettings)
        .where(sql`${appSettings.key} LIKE 'secret.%'`);

  await db.transaction(async (tx) => {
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

    // Re-insert in FK dependency order
    await insertChunked(tx, users, backup.tables.users);
    if (
      existingAdmin &&
      !(backup.tables.users ?? []).some((u) => String(u.id) === existingAdmin.id)
    ) {
      await tx.insert(users).values(existingAdmin).onConflictDoNothing();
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
  });

  invalidateHealthSummaryCache();
  await rescheduleBackgroundSchedulers();

  const rowCounts: Record<string, number> = {};
  for (const [k, list] of Object.entries(backup.tables)) {
    rowCounts[k] = Array.isArray(list) ? list.length : 0;
  }
  return { rowCounts, safetySnapshotId };
}
