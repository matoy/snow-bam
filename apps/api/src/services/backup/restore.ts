import { eq, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { AuthUser } from '@snow-bam/shared';
import { ADVISORY_LOCKS, tryAcquireAdvisoryLocks } from '../../db/advisory-lock.js';
import { getDb, type AppDb } from '../../db/client.js';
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
  userSessions,
  users,
} from '../../db/schema.js';
import { invalidateHealthSummaryCache } from '../diagram.service.js';
import { recordAudit } from '../audit.service.js';
import { rescheduleBackgroundSchedulers } from '../scheduler.service.js';
import {
  BackupConflictError,
  reviveDates,
  SafetySnapshotError,
  validateBackupOrThrow,
} from './payload.js';
import { countMissingAuditLogs } from './preview.js';
import { createDatabaseSnapshot } from './snapshots.js';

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

/**
 * Restores a validated backup inside a single atomic PostgreSQL transaction.
 * Automatically captures a pre-import safety snapshot and preserves the acting Global Admin
 * row (and existing encrypted secrets if the backup excludes secrets).
 */
export async function importDatabaseBackup(
  rawBackup: unknown,
  actor: AuthUser,
): Promise<{ rowCounts: Record<string, number>; safetySnapshotId: string }> {
  const backup = validateBackupOrThrow(rawBackup);

  const releaseLocks = await tryAcquireAdvisoryLocks([
    ADVISORY_LOCKS.dbRestore,
    ADVISORY_LOCKS.fullSync,
    ADVISORY_LOCKS.dbSnapshot,
    ADVISORY_LOCKS.serviceNowSync,
    ADVISORY_LOCKS.centreonSync,
  ]);
  if (!releaseLocks) {
    throw new BackupConflictError(
      'Another restore, synchronization, or scheduled snapshot is currently in progress. Please retry shortly.',
    );
  }

  try {
    let safetySnapshotId: string;
    try {
      const snap = await createDatabaseSnapshot({
        trigger: 'pre_import',
        includeSecrets: true,
        actorEmail: actor.email,
      });
      safetySnapshotId = snap.id;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await recordAudit({
        actor,
        action: 'db.import_aborted',
        targetType: 'database',
        metadata: { reason: 'safety_snapshot_failed', error: reason },
      }).catch(() => undefined);
      throw new SafetySnapshotError(
        `Restore aborted: the pre-import safety snapshot could not be created (${reason}). The database was not modified.`,
        { cause: err },
      );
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
                secretKeyId: s.secretKeyId,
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
        (backup.tables.notifications ?? []).filter((row) =>
          restoredUserIds.has(row.recipientUserId),
        ),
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
  } finally {
    await releaseLocks();
  }
}
