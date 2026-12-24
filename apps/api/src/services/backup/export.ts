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

export async function exportDatabaseBackupGzip(
  includeSecrets: boolean,
): Promise<{ buffer: Buffer; rowCounts: Record<string, number>; checksumSha256: string }> {
  const backup = await exportDatabaseBackup(includeSecrets);
  const buffer = await gzipAsync(Buffer.from(JSON.stringify(backup), 'utf8'));
  return { buffer, rowCounts: backup.rowCounts, checksumSha256: backup.checksumSha256 };
}
