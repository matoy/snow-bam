import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import {
  centreonStatusCache,
  cmdbItems,
  cmdbRelations,
  cmdbSyncRuns,
  diagramEdges,
  diagramNodes,
  diagramRedundancyGroups,
  domainApplications,
  domains,
  environmentDiagrams,
  teamApplications,
  teams,
} from '../db/schema.js';
import { getCentreonConnector, getSnowConnector } from '../connectors/factory.js';
import type { RawCmdbItem, RawCmdbRelation } from '../connectors/servicenow/types.js';
import type { CentreonHostSnapshot } from '../connectors/centreon/types.js';
import { getConnectorMode } from './settings.service.js';
import { invalidateHealthSummaryCache } from './diagram.service.js';

async function upsertCmdbItem(item: RawCmdbItem): Promise<string> {
  const db = getDb();
  const [row] = await db
    .insert(cmdbItems)
    .values({
      sysId: item.sysId,
      sysClassName: item.sysClassName,
      kind: item.kind,
      name: item.name,
      fqdn: item.fqdn,
      ipAddress: item.ipAddress,
      category: item.category,
      manufacturer: item.manufacturer,
      os: item.os,
      itDomain: item.itDomain,
      businessCriticality: item.businessCriticality,
      operationalStatus: item.operationalStatus,
      ownedBy: item.ownedBy,
      ownedByEmail: item.ownedByEmail,
      itApplicationOwner: item.itApplicationOwner ?? null,
      managedByGroup: item.managedByGroup ?? null,
      supportGroup: item.supportGroup,
      description: item.description,
      environmentName: item.environmentName,
      snowDeepLink: item.snowDeepLink,
      attributes: item.attributes,
      lastSyncedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: cmdbItems.sysId,
      set: {
        sysClassName: item.sysClassName,
        kind: item.kind,
        name: item.name,
        fqdn: item.fqdn,
        ipAddress: item.ipAddress,
        category: item.category,
        manufacturer: item.manufacturer,
        os: item.os,
        itDomain: item.itDomain,
        businessCriticality: item.businessCriticality,
        operationalStatus: item.operationalStatus,
        ownedBy: item.ownedBy,
        ownedByEmail: item.ownedByEmail,
        itApplicationOwner: item.itApplicationOwner ?? null,
        managedByGroup: item.managedByGroup ?? null,
        supportGroup: item.supportGroup,
        description: item.description,
        environmentName: item.environmentName,
        snowDeepLink: item.snowDeepLink,
        attributes: item.attributes,
        lastSyncedAt: new Date(),
      },
    })
    .returning({ id: cmdbItems.id });

  if (!row) throw new Error(`Failed to upsert CMDB item ${item.sysId}`);
  return row.id;
}

async function upsertCmdbItemsBatch(items: RawCmdbItem[]): Promise<void> {
  if (items.length === 0) return;
  const db = getDb();
  const deduped = Array.from(new Map(items.map((item) => [item.sysId, item])).values());
  const now = new Date();
  for (let i = 0; i < deduped.length; i += 100) {
    const chunk = deduped.slice(i, i + 100);
    await db
      .insert(cmdbItems)
      .values(
        chunk.map((item) => ({
          sysId: item.sysId,
          sysClassName: item.sysClassName,
          kind: item.kind,
          name: item.name,
          fqdn: item.fqdn,
          ipAddress: item.ipAddress,
          category: item.category,
          manufacturer: item.manufacturer,
          os: item.os,
          itDomain: item.itDomain,
          businessCriticality: item.businessCriticality,
          operationalStatus: item.operationalStatus,
          ownedBy: item.ownedBy,
          ownedByEmail: item.ownedByEmail,
          itApplicationOwner: item.itApplicationOwner ?? null,
          managedByGroup: item.managedByGroup ?? null,
          supportGroup: item.supportGroup,
          description: item.description,
          environmentName: item.environmentName,
          snowDeepLink: item.snowDeepLink,
          attributes: item.attributes,
          lastSyncedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: cmdbItems.sysId,
        set: {
          sysClassName: sql`excluded.sys_class_name`,
          kind: sql`excluded.kind`,
          name: sql`excluded.name`,
          fqdn: sql`excluded.fqdn`,
          ipAddress: sql`excluded.ip_address`,
          category: sql`excluded.category`,
          manufacturer: sql`excluded.manufacturer`,
          os: sql`excluded.os`,
          itDomain: sql`excluded.it_domain`,
          businessCriticality: sql`excluded.business_criticality`,
          operationalStatus: sql`excluded.operational_status`,
          ownedBy: sql`excluded.owned_by`,
          ownedByEmail: sql`excluded.owned_by_email`,
          itApplicationOwner: sql`excluded.it_application_owner`,
          managedByGroup: sql`excluded.managed_by_group`,
          supportGroup: sql`excluded.support_group`,
          description: sql`excluded.description`,
          environmentName: sql`excluded.environment_name`,
          snowDeepLink: sql`excluded.snow_deep_link`,
          attributes: sql`excluded.attributes`,
          lastSyncedAt: now,
        },
      });
  }
  invalidateHealthSummaryCache();
}

async function upsertCmdbRelations(rels: RawCmdbRelation[]): Promise<void> {
  if (rels.length === 0) return;
  const db = getDb();
  const deduped = Array.from(
    new Map(
      rels.map((rel) => [`${rel.parentSysId}|${rel.childSysId}|${rel.relationType}`, rel]),
    ).values(),
  );
  const now = new Date();
  for (let i = 0; i < deduped.length; i += 100) {
    const chunk = deduped.slice(i, i + 100);
    await db
      .insert(cmdbRelations)
      .values(
        chunk.map((rel) => ({
          parentSysId: rel.parentSysId,
          childSysId: rel.childSysId,
          relationType: rel.relationType,
          source: 'cmdb',
          lastSyncedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [cmdbRelations.parentSysId, cmdbRelations.childSysId, cmdbRelations.relationType],
        set: { lastSyncedAt: now },
      });
  }
  invalidateHealthSummaryCache();
}

export async function pruneRetiredCmdbItems(): Promise<number> {
  const db = getDb();
  const retiredRows = await db
    .select({ id: cmdbItems.id, sysId: cmdbItems.sysId })
    .from(cmdbItems)
    .where(sql`lower(coalesce(${cmdbItems.operationalStatus}, '')) = 'retired'`);
  if (retiredRows.length === 0) return 0;

  const retiredSysIds = retiredRows.map((r) => r.sysId);
  const retiredIds = retiredRows.map((r) => r.id);

  for (let i = 0; i < retiredSysIds.length; i += 200) {
    const chunk = retiredSysIds.slice(i, i + 200);
    await db.delete(cmdbRelations).where(inArray(cmdbRelations.parentSysId, chunk));
    await db.delete(cmdbRelations).where(inArray(cmdbRelations.childSysId, chunk));
  }
  for (let i = 0; i < retiredIds.length; i += 200) {
    const chunk = retiredIds.slice(i, i + 200);
    await db.delete(cmdbItems).where(inArray(cmdbItems.id, chunk));
  }
  invalidateHealthSummaryCache();
  return retiredRows.length;
}

export async function upsertCentreonSnapshots(snapshots: CentreonHostSnapshot[]): Promise<void> {
  if (snapshots.length === 0) return;
  const db = getDb();
  const deduped = Array.from(new Map(snapshots.map((snap) => [snap.hostId, snap])).values());
  const now = new Date();
  for (let i = 0; i < deduped.length; i += 100) {
    const chunk = deduped.slice(i, i + 100);
    await db
      .insert(centreonStatusCache)
      .values(
        chunk.map((snap) => ({
          hostId: snap.hostId,
          hostName: snap.hostName,
          hostAlias: snap.hostAlias,
          hostAddress: snap.hostAddress,
          hostStatus: snap.hostStatus,
          inDowntime: snap.inDowntime,
          acknowledged: snap.acknowledged,
          output: snap.output,
          servicesJson: snap.services,
          deepLink: snap.deepLink,
          lastSyncedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: centreonStatusCache.hostId,
        set: {
          hostName: sql`excluded.host_name`,
          hostAlias: sql`excluded.host_alias`,
          hostAddress: sql`excluded.host_address`,
          hostStatus: sql`excluded.host_status`,
          inDowntime: sql`excluded.in_downtime`,
          acknowledged: sql`excluded.acknowledged`,
          output: sql`excluded.output`,
          servicesJson: sql`excluded.services_json`,
          deepLink: sql`excluded.deep_link`,
          lastSyncedAt: now,
        },
      });
  }
  invalidateHealthSummaryCache();
}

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

const SYNC_DEDUPE_WINDOW_MS = 10 * 60 * 1000;

async function updateRunProgress(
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

async function touchEnvironmentDiagramsBySysIds(envSysIds: string[]): Promise<void> {
  if (envSysIds.length === 0) return;
  const db = getDb();
  const unique = Array.from(new Set(envSysIds.filter(Boolean)));
  const now = new Date();
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const envRows = await db
      .select({ id: cmdbItems.id })
      .from(cmdbItems)
      .where(inArray(cmdbItems.sysId, chunk));
    if (envRows.length === 0) continue;
    await db
      .insert(environmentDiagrams)
      .values(envRows.map((e) => ({ environmentItemId: e.id, lastCmdbSyncAt: now })))
      .onConflictDoUpdate({
        target: environmentDiagrams.environmentItemId,
        set: { lastCmdbSyncAt: now },
      });
  }
}

async function executeFullManualSync(runId: string, startedAtMs: number): Promise<void> {
  const details: SyncProgressDetails = {
    phase: 'servicenow_catalog',
    percent: 5,
    currentStep: 'Listing Business Applications from ServiceNow',
    snowAppsTotal: 0,
    snowAppsDone: 0,
    snowItemsUpserted: 0,
    snowRelationsUpserted: 0,
    centreonHostsTotal: 0,
    centreonHostsDone: 0,
    centreonServicesCount: 0,
    warnings: [],
  };

  try {
    await updateRunProgress(runId, details, 0);

    const snow = await getSnowConnector();
    if (snow.fetchFullCatalogGraph) {
      const catalog = await snow.fetchFullCatalogGraph(async (p) => {
        details.phase = p.stage === 'apps' ? 'servicenow_catalog' : 'servicenow_graphs';
        details.snowAppsTotal = p.appsTotal;
        details.snowRelationsUpserted = p.relationsFetched;
        details.currentStep = p.step;
        details.percent = Math.min(78, p.percent);
        await updateRunProgress(runId, details, p.itemsFetched);
      });

      details.snowAppsTotal = catalog.apps.length;
      details.snowAppsDone = catalog.apps.length;
      details.currentStep = `Saving ${catalog.apps.length} applications, ${catalog.items.length} CIs, and ${catalog.relations.length} relations`;
      await updateRunProgress(runId, details, details.snowItemsUpserted);

      await upsertCmdbItemsBatch(catalog.apps);
      await upsertCmdbItemsBatch(catalog.items);
      details.snowItemsUpserted = catalog.apps.length + catalog.items.length;
      await upsertCmdbRelations(catalog.relations);
      details.snowRelationsUpserted = catalog.relations.length;
      await touchEnvironmentDiagramsBySysIds(catalog.envSysIds);
      await pruneRetiredCmdbItems();
      details.percent = 80;
      await updateRunProgress(runId, details, details.snowItemsUpserted);
    } else {
      const apps = await snow.listBusinessApps();
      details.snowAppsTotal = apps.length;
      details.percent = 15;
      details.phase = 'servicenow_graphs';
      details.currentStep = `Found ${apps.length} Business Applications. Syncing CMDB graphs`;
      await updateRunProgress(runId, details, details.snowItemsUpserted);

      for (let i = 0; i < apps.length; i += 1) {
        const app = apps[i]!;
        details.currentItem = app.name;
        try {
          await upsertCmdbItem(app);
          details.snowItemsUpserted += 1;

          const graph = await snow.fetchAppGraph(app.sysId);
          if (graph) {
            const allGraphItems = [
              ...graph.environments,
              ...graph.dataInterfaces,
              ...graph.counterpartApps,
              ...graph.components,
            ];
            await upsertCmdbItemsBatch(allGraphItems);
            details.snowItemsUpserted += allGraphItems.length;
            await upsertCmdbRelations(graph.relations);
            details.snowRelationsUpserted += graph.relations.length;

            if (graph.environments.length > 0) {
              await touchEnvironmentDiagramsBySysIds(graph.environments.map((e) => e.sysId));
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unknown error';
          details.warnings.push(`ServiceNow graph warning (${app.name}): ${msg}`);
        }

        details.snowAppsDone = i + 1;
        const ratio = apps.length > 0 ? details.snowAppsDone / apps.length : 1;
        details.percent = Math.min(80, Math.round(15 + ratio * 65));
        await updateRunProgress(runId, details, details.snowItemsUpserted);
      }
    }

    const mode = await getConnectorMode();
    if (mode === 'mock') {
      await seedMockDemoTopology();
    }

    details.phase = 'centreon_hosts';
    details.currentItem = undefined;
    details.currentStep = 'Fetching hosts and services from Centreon';
    details.percent = 82;
    await updateRunProgress(runId, details, details.snowItemsUpserted);

    try {
      const centreon = await getCentreonConnector();
      const hosts = await centreon.fetchAllHostsWithServices(async (p) => {
        details.centreonHostsTotal = p.hostsCount;
        details.centreonServicesCount = p.servicesCount;
        if (p.isApproximate) {
          details.currentStep = `Centreon page ${p.page} (${p.hostsCount} hosts, ${p.servicesCount} services)`;
          details.percent = Math.min(94, Math.round(82 + (1 - 1 / (1 + p.page * 0.15)) * 12));
        } else {
          details.currentStep = `Centreon page ${p.page} / ${p.totalPages} (${p.hostsCount} hosts, ${p.servicesCount} services)`;
          details.percent = Math.min(
            94,
            Math.round(82 + (p.page / Math.max(1, p.totalPages)) * 12),
          );
        }
        await updateRunProgress(runId, details, details.snowItemsUpserted);
      });
      details.centreonHostsTotal = hosts.length;
      details.centreonServicesCount = hosts.reduce((acc, h) => acc + h.services.length, 0);
      details.percent = 95;
      details.currentStep = `Caching ${hosts.length} hosts and ${details.centreonServicesCount} services`;
      await updateRunProgress(runId, details, details.snowItemsUpserted);

      await upsertCentreonSnapshots(hosts);
      details.centreonHostsDone = hosts.length;
      details.percent = 98;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      details.warnings.push(`Centreon sync warning: ${msg}`);
    }

    details.phase = 'completed';
    details.currentStep = 'Synchronization completed';
    details.currentItem = undefined;
    details.percent = 100;
    details.durationMs = Date.now() - startedAtMs;

    await updateRunProgress(runId, details, details.snowItemsUpserted + details.centreonHostsDone, {
      status: 'succeeded',
      errorMessage: details.warnings.length > 0 ? `${details.warnings.length} warning(s)` : null,
      finishedAt: new Date(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sync failed';
    details.phase = 'failed';
    details.currentStep = message;
    details.currentItem = undefined;
    details.durationMs = Date.now() - startedAtMs;
    await updateRunProgress(runId, details, details.snowItemsUpserted + details.centreonHostsDone, {
      status: 'failed',
      errorMessage: message,
      finishedAt: new Date(),
    });
  }
}

export async function startFullManualSync(options?: { wait?: boolean }) {
  const db = getDb();
  const cutoff = new Date(Date.now() - SYNC_DEDUPE_WINDOW_MS);

  // Deduplicate concurrent manual full syncs within the active window
  const [activeRun] = await db
    .select()
    .from(cmdbSyncRuns)
    .where(
      and(
        eq(cmdbSyncRuns.scope, 'full'),
        eq(cmdbSyncRuns.status, 'running'),
        gt(cmdbSyncRuns.startedAt, cutoff),
      ),
    )
    .orderBy(desc(cmdbSyncRuns.startedAt))
    .limit(1);

  if (activeRun) {
    return { runId: activeRun.id, run: activeRun, alreadyRunning: true };
  }

  const initialDetails: SyncProgressDetails = {
    phase: 'starting',
    percent: 2,
    currentStep: 'Initializing full synchronization',
    snowAppsTotal: 0,
    snowAppsDone: 0,
    snowItemsUpserted: 0,
    snowRelationsUpserted: 0,
    centreonHostsTotal: 0,
    centreonHostsDone: 0,
    centreonServicesCount: 0,
    warnings: [],
  };

  const [created] = await db
    .insert(cmdbSyncRuns)
    .values({
      scope: 'full',
      status: 'running',
      itemCount: 0,
      detailsJson: initialDetails,
    })
    .returning();

  if (!created) {
    throw new Error('Failed to create sync run record');
  }

  const startedAtMs = created.startedAt.getTime();
  const job = executeFullManualSync(created.id, startedAtMs);

  if (options?.wait) {
    await job;
    const [finished] = await db
      .select()
      .from(cmdbSyncRuns)
      .where(eq(cmdbSyncRuns.id, created.id))
      .limit(1);
    return { runId: created.id, run: finished ?? created, alreadyRunning: false };
  }

  void job.catch(() => {
    // Errors are persisted on the sync run row inside executeFullManualSync
  });

  return { runId: created.id, run: created, alreadyRunning: false };
}

export async function syncCatalogAndGraphs(seedDemoGovernance = false): Promise<number> {
  const db = getDb();
  const [run] = await db
    .insert(cmdbSyncRuns)
    .values({ scope: 'catalog', status: 'running' })
    .returning({ id: cmdbSyncRuns.id });

  try {
    const snow = await getSnowConnector();
    let count = 0;

    if (snow.fetchFullCatalogGraph) {
      const catalog = await snow.fetchFullCatalogGraph();
      await upsertCmdbItemsBatch(catalog.apps);
      await upsertCmdbItemsBatch(catalog.items);
      await upsertCmdbRelations(catalog.relations);
      await touchEnvironmentDiagramsBySysIds(catalog.envSysIds);
      await pruneRetiredCmdbItems();
      count = catalog.apps.length + catalog.items.length;
    } else {
      const apps = await snow.listBusinessApps();
      for (const app of apps) {
        await upsertCmdbItem(app);
        count += 1;
        const graph = await snow.fetchAppGraph(app.sysId);
        if (graph) {
          const allGraphItems = [
            ...graph.environments,
            ...graph.dataInterfaces,
            ...graph.counterpartApps,
            ...graph.components,
          ];
          await upsertCmdbItemsBatch(allGraphItems);
          count += allGraphItems.length;
          await upsertCmdbRelations(graph.relations);
          if (graph.environments.length > 0) {
            await touchEnvironmentDiagramsBySysIds(graph.environments.map((e) => e.sysId));
          }
        }
      }
    }

    if (seedDemoGovernance) {
      const mode = await getConnectorMode();
      if (mode === 'mock') {
        await seedMockDemoTopology();
      }
    }

    if (run) {
      await db
        .update(cmdbSyncRuns)
        .set({ status: 'succeeded', itemCount: count, finishedAt: new Date() })
        .where(eq(cmdbSyncRuns.id, run.id));
    }
    return count;
  } catch (err) {
    if (run) {
      await db
        .update(cmdbSyncRuns)
        .set({
          status: 'failed',
          errorMessage: err instanceof Error ? err.message : 'Sync failed',
          finishedAt: new Date(),
        })
        .where(eq(cmdbSyncRuns.id, run.id));
    }
    throw err;
  }
}

export async function syncApplicationGraph(appSysId: string): Promise<{ itemCount: number }> {
  const db = getDb();
  const snow = await getSnowConnector();
  const graph = await snow.fetchAppGraph(appSysId);
  if (!graph) {
    throw new Error(`Business application ${appSysId} not found in ServiceNow`);
  }

  let count = 0;
  await upsertCmdbItem(graph.businessApp);
  count += 1;

  const allGraphItems = [
    ...graph.environments,
    ...graph.dataInterfaces,
    ...graph.counterpartApps,
    ...graph.components,
  ];
  await upsertCmdbItemsBatch(allGraphItems);
  count += allGraphItems.length;
  await upsertCmdbRelations(graph.relations);

  for (const env of graph.environments) {
    const [envRow] = await db
      .select({ id: cmdbItems.id })
      .from(cmdbItems)
      .where(eq(cmdbItems.sysId, env.sysId))
      .limit(1);
    if (envRow) {
      await db
        .insert(environmentDiagrams)
        .values({ environmentItemId: envRow.id, lastCmdbSyncAt: new Date() })
        .onConflictDoUpdate({
          target: environmentDiagrams.environmentItemId,
          set: { lastCmdbSyncAt: new Date() },
        });
    }
  }
  invalidateHealthSummaryCache();

  return { itemCount: count };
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

export async function runAutoServiceNowSync(): Promise<{
  itemCount: number;
  appsCount: number;
  relationsCount: number;
  warnings: string[];
}> {
  const db = getDb();
  const startedAtMs = Date.now();
  const details: SyncProgressDetails = {
    phase: 'servicenow_catalog',
    percent: 5,
    currentStep: 'Scheduled ServiceNow CMDB sync',
    snowAppsTotal: 0,
    snowAppsDone: 0,
    snowItemsUpserted: 0,
    snowRelationsUpserted: 0,
    centreonHostsTotal: 0,
    centreonHostsDone: 0,
    centreonServicesCount: 0,
    warnings: [],
  };

  const [run] = await db
    .insert(cmdbSyncRuns)
    .values({ scope: 'auto_servicenow', status: 'running', itemCount: 0, detailsJson: details })
    .returning({ id: cmdbSyncRuns.id });

  try {
    const snow = await getSnowConnector();
    if (snow.fetchFullCatalogGraph) {
      const catalog = await snow.fetchFullCatalogGraph(async (p) => {
        details.phase = p.stage === 'apps' ? 'servicenow_catalog' : 'servicenow_graphs';
        details.snowAppsTotal = p.appsTotal;
        details.snowRelationsUpserted = p.relationsFetched;
        details.currentStep = p.step;
        details.percent = Math.min(90, Math.round(p.percent * 1.1));
        if (run) await updateRunProgress(run.id, details, p.itemsFetched);
      });
      details.snowAppsTotal = catalog.apps.length;
      details.snowAppsDone = catalog.apps.length;
      await upsertCmdbItemsBatch(catalog.apps);
      await upsertCmdbItemsBatch(catalog.items);
      details.snowItemsUpserted = catalog.apps.length + catalog.items.length;
      await upsertCmdbRelations(catalog.relations);
      details.snowRelationsUpserted = catalog.relations.length;
      await touchEnvironmentDiagramsBySysIds(catalog.envSysIds);
      await pruneRetiredCmdbItems();
    } else {
      const apps = await snow.listBusinessApps();
      details.snowAppsTotal = apps.length;
      details.phase = 'servicenow_graphs';
      details.percent = 15;
      if (run) await updateRunProgress(run.id, details, 0);

      for (let i = 0; i < apps.length; i += 1) {
        const app = apps[i]!;
        details.currentItem = app.name;
        try {
          await upsertCmdbItem(app);
          details.snowItemsUpserted += 1;

          const graph = await snow.fetchAppGraph(app.sysId);
          if (graph) {
            const allGraphItems = [
              ...graph.environments,
              ...graph.dataInterfaces,
              ...graph.counterpartApps,
              ...graph.components,
            ];
            await upsertCmdbItemsBatch(allGraphItems);
            details.snowItemsUpserted += allGraphItems.length;
            await upsertCmdbRelations(graph.relations);
            details.snowRelationsUpserted += graph.relations.length;

            if (graph.environments.length > 0) {
              await touchEnvironmentDiagramsBySysIds(graph.environments.map((e) => e.sysId));
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unknown error';
          details.warnings.push(`ServiceNow graph warning (${app.name}): ${msg}`);
        }
        details.snowAppsDone = i + 1;
        const ratio = apps.length > 0 ? details.snowAppsDone / apps.length : 1;
        details.percent = Math.min(98, Math.round(15 + ratio * 83));
        if (run) await updateRunProgress(run.id, details, details.snowItemsUpserted);
      }
    }

    details.phase = 'completed';
    details.currentStep = 'Scheduled ServiceNow sync completed';
    details.currentItem = undefined;
    details.percent = 100;
    details.durationMs = Date.now() - startedAtMs;

    if (run) {
      await updateRunProgress(run.id, details, details.snowItemsUpserted, {
        status: 'succeeded',
        errorMessage: details.warnings.length > 0 ? `${details.warnings.length} warning(s)` : null,
        finishedAt: new Date(),
      });
    }
    await pruneOldSyncRuns(200).catch(() => {});
    return {
      itemCount: details.snowItemsUpserted,
      appsCount: details.snowAppsTotal,
      relationsCount: details.snowRelationsUpserted,
      warnings: details.warnings,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Auto ServiceNow sync failed';
    details.phase = 'failed';
    details.currentStep = message;
    details.durationMs = Date.now() - startedAtMs;
    if (run) {
      await updateRunProgress(run.id, details, details.snowItemsUpserted, {
        status: 'failed',
        errorMessage: message,
        finishedAt: new Date(),
      });
    }
    await pruneOldSyncRuns(200).catch(() => {});
    throw err;
  }
}

export async function runAutoCentreonSync(): Promise<{
  hostsCount: number;
  servicesCount: number;
}> {
  const db = getDb();
  const startedAtMs = Date.now();
  const details: SyncProgressDetails = {
    phase: 'centreon_hosts',
    percent: 10,
    currentStep: 'Scheduled Centreon polling',
    snowAppsTotal: 0,
    snowAppsDone: 0,
    snowItemsUpserted: 0,
    snowRelationsUpserted: 0,
    centreonHostsTotal: 0,
    centreonHostsDone: 0,
    centreonServicesCount: 0,
    warnings: [],
  };

  const [run] = await db
    .insert(cmdbSyncRuns)
    .values({ scope: 'auto_centreon', status: 'running', itemCount: 0, detailsJson: details })
    .returning({ id: cmdbSyncRuns.id });

  try {
    const centreon = await getCentreonConnector();
    const hosts = await centreon.fetchAllHostsWithServices(async (p) => {
      details.centreonHostsTotal = p.hostsCount;
      details.centreonServicesCount = p.servicesCount;
      if (p.isApproximate) {
        details.currentStep = `Centreon page ${p.page} (${p.hostsCount} hosts, ${p.servicesCount} services)`;
        details.percent = Math.min(90, Math.round(10 + (1 - 1 / (1 + p.page * 0.15)) * 80));
      } else {
        details.currentStep = `Centreon page ${p.page} / ${p.totalPages} (${p.hostsCount} hosts, ${p.servicesCount} services)`;
        details.percent = Math.min(90, Math.round(10 + (p.page / Math.max(1, p.totalPages)) * 80));
      }
      if (run) await updateRunProgress(run.id, details, p.hostsCount);
    });

    details.centreonHostsTotal = hosts.length;
    details.centreonServicesCount = hosts.reduce((acc, h) => acc + h.services.length, 0);
    await upsertCentreonSnapshots(hosts);
    details.centreonHostsDone = hosts.length;
    details.phase = 'completed';
    details.currentStep = 'Scheduled Centreon polling completed';
    details.percent = 100;
    details.durationMs = Date.now() - startedAtMs;

    if (run) {
      await updateRunProgress(run.id, details, hosts.length, {
        status: 'succeeded',
        errorMessage: null,
        finishedAt: new Date(),
      });
    }
    await pruneOldSyncRuns(200).catch(() => {});
    return { hostsCount: hosts.length, servicesCount: details.centreonServicesCount };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Auto Centreon sync failed';
    details.phase = 'failed';
    details.currentStep = message;
    details.durationMs = Date.now() - startedAtMs;
    if (run) {
      await updateRunProgress(run.id, details, details.centreonHostsDone, {
        status: 'failed',
        errorMessage: message,
        finishedAt: new Date(),
      });
    }
    await pruneOldSyncRuns(200).catch(() => {});
    throw err;
  }
}

export async function syncCentreonCache(): Promise<number> {
  const centreon = await getCentreonConnector();
  const hosts = await centreon.fetchAllHostsWithServices();
  await upsertCentreonSnapshots(hosts);
  return hosts.length;
}

/**
 * Targeted live Centreon refresh strictly for the host IDs (or all hosts if none bound yet)
 * currently displayed in an environment diagram or view.
 */
export async function refreshCentreonLiveForHosts(
  hostIds: number[],
): Promise<CentreonHostSnapshot[]> {
  const centreon = await getCentreonConnector();
  const snapshots =
    hostIds.length > 0
      ? await centreon.fetchHostsByIds(Array.from(new Set(hostIds)))
      : await centreon.fetchAllHostsWithServices();
  await upsertCentreonSnapshots(snapshots);
  return snapshots;
}

/**
 * Seeds generic demo domains, teams, app assignments, and the HA load-balanced frontend pool
 * so that first-time mock boots showcase the 8-role RBAC & HA degraded-mode modeling immediately.
 */
async function seedMockDemoTopology(): Promise<void> {
  const db = getDb();
  const existingDomains = await db.select({ id: domains.id }).from(domains).limit(1);
  if (existingDomains.length > 0) return;

  const [digitalDomain] = await db
    .insert(domains)
    .values({
      name: 'Digital Commerce',
      description: 'Customer-facing web, checkout, and payment applications',
      snowItDomainFilter: 'Digital',
    })
    .returning({ id: domains.id });

  const [opsDomain] = await db
    .insert(domains)
    .values({
      name: 'Operations & Finance',
      description: 'ERP, supply chain, and corporate finance platforms',
      snowItDomainFilter: 'Operations',
    })
    .returning({ id: domains.id });

  if (!digitalDomain || !opsDomain) return;

  const [storefrontTeam] = await db
    .insert(teams)
    .values({
      domainId: digitalDomain.id,
      name: 'Storefront Squad',
      description: 'Owns E-Commerce Storefront environments',
    })
    .returning({ id: teams.id });

  const [paymentsTeam] = await db
    .insert(teams)
    .values({
      domainId: digitalDomain.id,
      name: 'Payments Squad',
      description: 'Owns Payment Gateway Hub',
    })
    .returning({ id: teams.id });

  const [erpTeam] = await db
    .insert(teams)
    .values({
      domainId: opsDomain.id,
      name: 'ERP Ops',
      description: 'Owns Supply Chain ERP',
    })
    .returning({ id: teams.id });

  const [financeTeam] = await db
    .insert(teams)
    .values({
      domainId: opsDomain.id,
      name: 'Finance IT',
      description: 'Owns Finance Reporting Portal',
    })
    .returning({ id: teams.id });

  const appRows = await db
    .select({ id: cmdbItems.id, sysId: cmdbItems.sysId })
    .from(cmdbItems)
    .where(
      inArray(cmdbItems.sysId, [
        'ba-ecommerce-001',
        'ba-erp-002',
        'ba-finance-003',
        'ba-payments-004',
      ]),
    );
  const appIdBySys = new Map(appRows.map((a) => [a.sysId, a.id]));

  const ecomId = appIdBySys.get('ba-ecommerce-001');
  const payId = appIdBySys.get('ba-payments-004');
  const erpId = appIdBySys.get('ba-erp-002');
  const finId = appIdBySys.get('ba-finance-003');

  if (ecomId && storefrontTeam) {
    await db
      .insert(domainApplications)
      .values({ domainId: digitalDomain.id, appItemId: ecomId })
      .onConflictDoNothing();
    await db
      .insert(teamApplications)
      .values({ teamId: storefrontTeam.id, appItemId: ecomId })
      .onConflictDoNothing();
  }
  if (payId && paymentsTeam) {
    await db
      .insert(domainApplications)
      .values({ domainId: digitalDomain.id, appItemId: payId })
      .onConflictDoNothing();
    await db
      .insert(teamApplications)
      .values({ teamId: paymentsTeam.id, appItemId: payId })
      .onConflictDoNothing();
  }
  if (erpId && erpTeam) {
    await db
      .insert(domainApplications)
      .values({ domainId: opsDomain.id, appItemId: erpId })
      .onConflictDoNothing();
    await db
      .insert(teamApplications)
      .values({ teamId: erpTeam.id, appItemId: erpId })
      .onConflictDoNothing();
  }
  if (finId && financeTeam) {
    await db
      .insert(domainApplications)
      .values({ domainId: opsDomain.id, appItemId: finId })
      .onConflictDoNothing();
    await db
      .insert(teamApplications)
      .values({ teamId: financeTeam.id, appItemId: finId })
      .onConflictDoNothing();
  }

  // Pre-configure HA redundancy group on E-Commerce Prod: web-front-01 + web-front-02 behind f5-ecom-lb-01
  const [ecomProd] = await db
    .select({ id: cmdbItems.id })
    .from(cmdbItems)
    .where(eq(cmdbItems.sysId, 'bs-ecom-prod'))
    .limit(1);
  if (!ecomProd) return;

  const existingGroups = await db
    .select({ id: diagramRedundancyGroups.id })
    .from(diagramRedundancyGroups)
    .where(eq(diagramRedundancyGroups.environmentItemId, ecomProd.id))
    .limit(1);
  if (existingGroups.length > 0) return;

  const [haPool] = await db
    .insert(diagramRedundancyGroups)
    .values({
      environmentItemId: ecomProd.id,
      name: 'Web Frontends Pool (HA)',
      minHealthy: 1,
      color: '#3b82f6',
    })
    .returning({ id: diagramRedundancyGroups.id });

  const prodCis = await db
    .select({
      id: cmdbItems.id,
      sysId: cmdbItems.sysId,
      name: cmdbItems.name,
      sysClassName: cmdbItems.sysClassName,
    })
    .from(cmdbItems)
    .where(
      inArray(cmdbItems.sysId, [
        'ci-f5-ecom-01',
        'ci-web-ecom-01',
        'ci-web-ecom-02',
        'ci-srv-db-01',
        'ci-db-orders-pg',
        'ci-aks-ecom-01',
        'ci-net-stack-01',
        'ci-net-sw-01',
        'ci-net-sw-02',
        'ci-vpn-hq-cloud',
      ]),
    );

  const positions: Record<string, { x: number; y: number; shared?: boolean; group?: boolean }> = {
    'ci-f5-ecom-01': { x: 420, y: 60 },
    'ci-web-ecom-01': { x: 240, y: 240, group: true },
    'ci-web-ecom-02': { x: 600, y: 240, group: true },
    'ci-srv-db-01': { x: 240, y: 440 },
    'ci-db-orders-pg': { x: 240, y: 610 },
    'ci-aks-ecom-01': { x: 600, y: 440 },
    'ci-net-stack-01': { x: 960, y: 240, shared: true },
    'ci-net-sw-01': { x: 880, y: 440, shared: true },
    'ci-net-sw-02': { x: 1120, y: 440, shared: true },
    'ci-vpn-hq-cloud': { x: 960, y: 60, shared: true },
  };

  for (const ci of prodCis) {
    const pos = positions[ci.sysId] ?? { x: 100, y: 100 };
    await db
      .insert(diagramNodes)
      .values({
        environmentItemId: ecomProd.id,
        nodeKey: ci.sysId,
        source: 'cmdb',
        cmdbItemId: ci.id,
        label: ci.name,
        subtitle: ci.sysClassName,
        impact: 'critical',
        redundancyGroupId: pos.group && haPool ? haPool.id : null,
        positionX: pos.x,
        positionY: pos.y,
        isSharedOrNetwork: Boolean(pos.shared),
      })
      .onConflictDoNothing();
  }

  await db.insert(diagramEdges).values([
    {
      environmentItemId: ecomProd.id,
      sourceNodeKey: 'ci-f5-ecom-01',
      targetNodeKey: 'ci-web-ecom-01',
      label: 'Balances',
      source: 'manual',
      style: 'solid',
    },
    {
      environmentItemId: ecomProd.id,
      sourceNodeKey: 'ci-f5-ecom-01',
      targetNodeKey: 'ci-web-ecom-02',
      label: 'Balances',
      source: 'manual',
      style: 'solid',
    },
    {
      environmentItemId: ecomProd.id,
      sourceNodeKey: 'ci-web-ecom-01',
      targetNodeKey: 'ci-srv-db-01',
      label: 'SQL',
      source: 'manual',
      style: 'solid',
    },
    {
      environmentItemId: ecomProd.id,
      sourceNodeKey: 'ci-web-ecom-02',
      targetNodeKey: 'ci-aks-ecom-01',
      label: 'REST',
      source: 'manual',
      style: 'solid',
    },
  ]);

  await db
    .update(environmentDiagrams)
    .set({ hasLayoutSaved: true, updatedAt: new Date() })
    .where(eq(environmentDiagrams.environmentItemId, ecomProd.id));
}
