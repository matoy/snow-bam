import { notLike } from 'drizzle-orm';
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
  computeBackupChecksum,
  gzipAsync,
  type DatabaseBackupPayload,
  type DatabaseBackupTables,
} from './payload.js';

/**
 * Exports all persistent business, governance, modeling, CMDB, and configuration data.
 * Ephemeral tables (sessions, OIDC states, Centreon cache, sync logs) are intentionally excluded.
 */
export async function exportDatabaseBackup(
  includeSecrets: boolean,
): Promise<DatabaseBackupPayload> {
  const db = getDb();
  const tables: DatabaseBackupTables = await db.transaction(
    async (tx) => {
      const userRows = await tx.select().from(users);
      const settingRows = includeSecrets
        ? await tx.select().from(appSettings)
        : await tx.select().from(appSettings).where(notLike(appSettings.key, 'secret.%'));
      const domainRows = await tx.select().from(domains);
      const domainMemberRows = await tx.select().from(domainMemberships);
      const teamRows = await tx.select().from(teams);
      const teamMemberRows = await tx.select().from(teamMemberships);
      const cmdbItemRows = await tx.select().from(cmdbItems);
      const cmdbRelRows = await tx.select().from(cmdbRelations);
      const domAppRows = await tx.select().from(domainApplications);
      const teamAppRows = await tx.select().from(teamApplications);
      const envDiagRows = await tx.select().from(environmentDiagrams);
      const groupRows = await tx.select().from(diagramRedundancyGroups);
      const nodeRows = await tx.select().from(diagramNodes);
      const bindingRows = await tx.select().from(componentCentreonBindings);
      const edgeRows = await tx.select().from(diagramEdges);
      const annotationRows = await tx.select().from(diagramAnnotations);
      const downtimeRows = await tx.select().from(downtimeExecutions);
      const auditRows = await tx.select().from(auditLogs);
      const notificationRows = await tx.select().from(notifications);

      return {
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
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );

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

export async function exportDatabaseBackupGzip(
  includeSecrets: boolean,
): Promise<{ buffer: Buffer; rowCounts: Record<string, number>; checksumSha256: string }> {
  const backup = await exportDatabaseBackup(includeSecrets);
  const buffer = await gzipAsync(Buffer.from(JSON.stringify(backup), 'utf8'));
  return { buffer, rowCounts: backup.rowCounts, checksumSha256: backup.checksumSha256 };
}
