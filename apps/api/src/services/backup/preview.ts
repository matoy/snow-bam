import { sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { AuthUser } from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import {
  appSettings,
  auditLogs,
  cmdbItems,
  cmdbRelations,
  componentCentreonBindings,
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
  users,
} from '../../db/schema.js';
import {
  validateBackupOrThrow,
  type DatabaseBackupPreview,
  type DatabaseBackupPreviewWarning,
  type DatabaseBackupTableDiff,
  type DatabaseBackupTables,
} from './payload.js';

/** Audit entries are merged on restore: only those unknown to this database are added. */
export async function countMissingAuditLogs(rows: Array<Record<string, unknown>>): Promise<number> {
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
