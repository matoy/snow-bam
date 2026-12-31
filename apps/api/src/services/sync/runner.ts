import { and, desc, eq, gt } from 'drizzle-orm';
import { ADVISORY_LOCKS, tryAcquireAdvisoryLock } from '../../db/advisory-lock.js';
import { getDb } from '../../db/client.js';
import { cmdbSyncRuns } from '../../db/schema.js';
import { getCentreonConnector, getSnowConnector } from '../../connectors/factory.js';
import type { CentreonHostSnapshot } from '../../connectors/centreon/types.js';
import { getConnectorMode } from '../settings.service.js';
import { invalidateHealthSummaryCache } from '../diagram.service.js';
import {
  pruneRetiredCmdbItems,
  seedMockDemoTopology,
  touchEnvironmentDiagramsBySysIds,
  upsertCentreonSnapshots,
  upsertCmdbItem,
  upsertCmdbItemsBatch,
  upsertCmdbRelations,
} from './persistence.js';
import {
  createInitialSyncDetails,
  pruneOldSyncRuns,
  SYNC_DEDUPE_WINDOW_MS,
  updateRunProgress,
  type SyncProgressDetails,
} from './progress.js';

async function syncServiceNowAppsFallback(
  runId: string | null,
  details: SyncProgressDetails,
  snow: Awaited<ReturnType<typeof getSnowConnector>>,
  startPercent: number,
  maxPercent: number,
): Promise<void> {
  const apps = await snow.listBusinessApps();
  details.snowAppsTotal = apps.length;
  details.percent = startPercent;
  details.phase = 'servicenow_graphs';
  details.currentStep = `Found ${apps.length} Business Applications. Syncing CMDB graphs`;
  if (runId) await updateRunProgress(runId, details, details.snowItemsUpserted);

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
    details.percent = Math.min(
      maxPercent,
      Math.round(startPercent + ratio * (maxPercent - startPercent)),
    );
    if (runId) await updateRunProgress(runId, details, details.snowItemsUpserted);
  }
}

async function executeFullManualSync(runId: string, startedAtMs: number): Promise<void> {
  const details = createInitialSyncDetails(
    'servicenow_catalog',
    5,
    'Listing Business Applications from ServiceNow',
  );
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
      await syncServiceNowAppsFallback(runId, details, snow, 15, 80);
    }

    if ((await getConnectorMode()) === 'mock') await seedMockDemoTopology();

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
        details.currentStep = p.isApproximate
          ? `Centreon page ${p.page} (${p.hostsCount} hosts, ${p.servicesCount} services)`
          : `Centreon page ${p.page} / ${p.totalPages} (${p.hostsCount} hosts, ${p.servicesCount} services)`;
        details.percent = p.isApproximate
          ? Math.min(94, Math.round(82 + (1 - 1 / (1 + p.page * 0.15)) * 12))
          : Math.min(94, Math.round(82 + (p.page / Math.max(1, p.totalPages)) * 12));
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
      details.warnings.push(
        `Centreon sync warning: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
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
  const releaseLock = await tryAcquireAdvisoryLock(ADVISORY_LOCKS.fullSync);
  if (!releaseLock) {
    const [activeRun] = await db
      .select()
      .from(cmdbSyncRuns)
      .where(and(eq(cmdbSyncRuns.scope, 'full'), eq(cmdbSyncRuns.status, 'running')))
      .orderBy(desc(cmdbSyncRuns.startedAt))
      .limit(1);
    const run = activeRun ?? {
      id: 'running',
      scope: 'full',
      targetId: null,
      status: 'running',
      itemCount: 0,
      detailsJson: createInitialSyncDetails('starting', 2, 'Synchronization already in progress'),
      errorMessage: null,
      startedAt: new Date(),
      finishedAt: null,
    };
    return {
      runId: run.id,
      run,
      alreadyRunning: true,
    };
  }

  let created: typeof cmdbSyncRuns.$inferSelect | undefined;
  try {
    const cutoff = new Date(Date.now() - SYNC_DEDUPE_WINDOW_MS);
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
      await releaseLock();
      return { runId: activeRun.id, run: activeRun, alreadyRunning: true };
    }

    [created] = await db
      .insert(cmdbSyncRuns)
      .values({
        scope: 'full',
        status: 'running',
        itemCount: 0,
        detailsJson: createInitialSyncDetails('starting', 2, 'Initializing full synchronization'),
      })
      .returning();
    if (!created) throw new Error('Failed to create sync run record');
  } catch (err) {
    await releaseLock();
    throw err;
  }

  const job = executeFullManualSync(created.id, created.startedAt.getTime()).finally(() =>
    releaseLock(),
  );
  if (options?.wait) {
    await job;
    const [finished] = await db
      .select()
      .from(cmdbSyncRuns)
      .where(eq(cmdbSyncRuns.id, created.id))
      .limit(1);
    return { runId: created.id, run: finished ?? created, alreadyRunning: false };
  }
  void job.catch(() => {});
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
      const details = createInitialSyncDetails('servicenow_graphs', 0, '');
      await syncServiceNowAppsFallback(null, details, snow, 0, 100);
      count = details.snowItemsUpserted;
    }
    if (seedDemoGovernance && (await getConnectorMode()) === 'mock') await seedMockDemoTopology();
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
  const snow = await getSnowConnector();
  const graph = await snow.fetchAppGraph(appSysId);
  if (!graph) throw new Error(`Business application ${appSysId} not found in ServiceNow`);

  await upsertCmdbItem(graph.businessApp);
  const allGraphItems = [
    ...graph.environments,
    ...graph.dataInterfaces,
    ...graph.counterpartApps,
    ...graph.components,
  ];
  await upsertCmdbItemsBatch(allGraphItems);
  await upsertCmdbRelations(graph.relations);

  await touchEnvironmentDiagramsBySysIds(graph.environments.map((e) => e.sysId));
  invalidateHealthSummaryCache();
  return { itemCount: 1 + allGraphItems.length };
}

export async function runAutoServiceNowSync(): Promise<{
  itemCount: number;
  appsCount: number;
  relationsCount: number;
  warnings: string[];
}> {
  const db = getDb();
  const startedAtMs = Date.now();
  const details = createInitialSyncDetails(
    'servicenow_catalog',
    5,
    'Scheduled ServiceNow CMDB sync',
  );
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
      await syncServiceNowAppsFallback(run?.id ?? null, details, snow, 15, 98);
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
  const details = createInitialSyncDetails('centreon_hosts', 10, 'Scheduled Centreon polling');
  const [run] = await db
    .insert(cmdbSyncRuns)
    .values({ scope: 'auto_centreon', status: 'running', itemCount: 0, detailsJson: details })
    .returning({ id: cmdbSyncRuns.id });
  try {
    const centreon = await getCentreonConnector();
    const hosts = await centreon.fetchAllHostsWithServices(async (p) => {
      details.centreonHostsTotal = p.hostsCount;
      details.centreonServicesCount = p.servicesCount;
      details.currentStep = p.isApproximate
        ? `Centreon page ${p.page} (${p.hostsCount} hosts, ${p.servicesCount} services)`
        : `Centreon page ${p.page} / ${p.totalPages} (${p.hostsCount} hosts, ${p.servicesCount} services)`;
      details.percent = p.isApproximate
        ? Math.min(90, Math.round(10 + (1 - 1 / (1 + p.page * 0.15)) * 80))
        : Math.min(90, Math.round(10 + (p.page / Math.max(1, p.totalPages)) * 80));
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
