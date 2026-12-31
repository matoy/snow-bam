import { inArray } from 'drizzle-orm';
import {
  DiagramMonitoringOverridesSchema,
  computeHealthRollup,
  resolveEffectiveCmdbSchema,
  type CentreonBinding,
  type CentreonCheckTarget,
  type HealthStatus,
  type RedundancyGroup,
  type RollupComponentInput,
} from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import {
  cmdbItems,
  componentCentreonBindings,
  diagramNodes,
  diagramRedundancyGroups,
  environmentDiagrams,
} from '../../db/schema.js';
import { getCentreonConfig, getServiceNowConfig } from '../settings.service.js';
import { autoMatchHostIndexed, buildComponentHealth } from './matching.js';
import {
  clearDiagramReferenceCache,
  getCentreonCacheIndex,
  getRelationAdjacency,
} from './reference-cache.js';
import {
  deriveCmdbHaPools,
  diagramRelationTypes,
  isCmdbItemVisibleOnDiagram,
  pushToMapArray,
  resolvePoolMembership,
  traverseEnvironmentCmdbGraph,
} from './scope.js';

export interface EnvironmentHealthSummary {
  status: HealthStatus;
  inDowntime: boolean;
  acknowledged: boolean;
  degraded: boolean;
  componentCount: number;
  monitoredComponentCount: number;
}

const HEALTH_BATCH_CACHE_TTL_MS = 15_000;
let healthSummaryCache: {
  expiresAt: number;
  byEnvId: Map<string, EnvironmentHealthSummary>;
} | null = null;

let cacheVersion = 0;
let publishInvalidation: (() => void) | null = null;

export function setHealthCacheInvalidationPublisher(publisher: (() => void) | null): void {
  publishInvalidation = publisher;
}

export function clearLocalHealthSummaryCache(): void {
  healthSummaryCache = null;
  cacheVersion += 1;
  clearDiagramReferenceCache();
}

export function invalidateHealthSummaryCache(): void {
  clearLocalHealthSummaryCache();
  publishInvalidation?.();
}

export async function computeEnvironmentsHealthBatch(
  envItems: Array<typeof cmdbItems.$inferSelect>,
): Promise<Map<string, EnvironmentHealthSummary>> {
  const result = new Map<string, EnvironmentHealthSummary>();
  if (envItems.length === 0) return result;

  const now = Date.now();
  if (
    healthSummaryCache &&
    healthSummaryCache.expiresAt > now &&
    envItems.every((e) => healthSummaryCache!.byEnvId.has(e.id))
  ) {
    for (const env of envItems) {
      const hit = healthSummaryCache.byEnvId.get(env.id);
      if (hit) result.set(env.id, hit);
    }
    return result;
  }

  const versionAtStart = cacheVersion;
  const db = getDb();
  const [snowCfg, centreonCfg] = await Promise.all([getServiceNowConfig(), getCentreonConfig()]);
  const schema = resolveEffectiveCmdbSchema(snowCfg);
  const envIds = Array.from(new Set(envItems.map((e) => e.id)));
  const relTypes = diagramRelationTypes(schema);

  const [cacheIndex, adjacency, savedNodeRows, groupRows, bindingRows, allCmdbItems, diagramRows] =
    await Promise.all([
      getCentreonCacheIndex(centreonCfg.autoMatch),
      getRelationAdjacency(relTypes),
      db.select().from(diagramNodes).where(inArray(diagramNodes.environmentItemId, envIds)),
      db
        .select()
        .from(diagramRedundancyGroups)
        .where(inArray(diagramRedundancyGroups.environmentItemId, envIds)),
      db
        .select()
        .from(componentCentreonBindings)
        .where(inArray(componentCentreonBindings.environmentItemId, envIds)),
      db.select().from(cmdbItems),
      db
        .select({
          id: environmentDiagrams.environmentItemId,
          overrides: environmentDiagrams.monitoringOverrides,
          suppressedCmdbPoolSysIds: environmentDiagrams.suppressedCmdbPoolSysIds,
        })
        .from(environmentDiagrams)
        .where(inArray(environmentDiagrams.environmentItemId, envIds)),
    ]);

  const rulesByEnv = new Map(
    diagramRows.map(({ id, overrides }) => [
      id,
      { ...centreonCfg.diagramMonitoring, ...DiagramMonitoringOverridesSchema.parse(overrides) },
    ]),
  );
  const suppressedPoolsByEnv = new Map(
    diagramRows.map(({ id, suppressedCmdbPoolSysIds }) => [
      id,
      Array.isArray(suppressedCmdbPoolSysIds)
        ? suppressedCmdbPoolSysIds.filter((s): s is string => typeof s === 'string' && s.length > 0)
        : [],
    ]),
  );
  const cmdbBySysId = new Map<string, typeof cmdbItems.$inferSelect>();
  const cmdbById = new Map<string, typeof cmdbItems.$inferSelect>();
  for (const item of allCmdbItems) {
    cmdbBySysId.set(item.sysId, item);
    cmdbById.set(item.id, item);
  }

  const savedNodesByEnv = new Map<string, Array<typeof diagramNodes.$inferSelect>>();
  for (const n of savedNodeRows) pushToMapArray(savedNodesByEnv, n.environmentItemId, n);

  const groupsByEnv = new Map<string, RedundancyGroup[]>();
  for (const g of groupRows) {
    pushToMapArray(groupsByEnv, g.environmentItemId, {
      id: g.id,
      name: g.name,
      minHealthy: g.minHealthy,
      color: g.color,
      positionX: g.positionX ?? null,
      positionY: g.positionY ?? null,
      width: g.width ?? null,
      height: g.height ?? null,
      cmdbPoolSysId: g.cmdbPoolSysId ?? null,
      serviceChecks: Array.isArray(g.serviceChecks) ? g.serviceChecks : [],
    });
  }

  const bindingsByEnv = new Map<
    string,
    Map<string, typeof componentCentreonBindings.$inferSelect>
  >();
  for (const b of bindingRows) {
    let envMap = bindingsByEnv.get(b.environmentItemId);
    if (!envMap) {
      envMap = new Map();
      bindingsByEnv.set(b.environmentItemId, envMap);
    }
    envMap.set(b.nodeKey, b);
  }

  const defaultBinding: CentreonBinding = {
    mode: 'auto',
    hostId: null,
    hostName: null,
    serviceIds: [],
    serviceNames: [],
  };

  const nextCacheMap = new Map<string, EnvironmentHealthSummary>(
    healthSummaryCache && healthSummaryCache.expiresAt > now ? healthSummaryCache.byEnvId : [],
  );

  for (const env of envItems) {
    const monitoringRules = rulesByEnv.get(env.id) ?? centreonCfg.diagramMonitoring;
    const envSavedNodes = savedNodesByEnv.get(env.id) ?? [];
    const savedByKey = new Map(envSavedNodes.map((n) => [n.nodeKey, n]));
    const envBindings = bindingsByEnv.get(env.id);
    const traversed = traverseEnvironmentCmdbGraph(env.sysId, adjacency, cmdbBySysId, schema);
    const derivedPools = deriveCmdbHaPools(
      env.id,
      traversed,
      cmdbBySysId,
      groupsByEnv.get(env.id) ?? [],
      schema,
      monitoringRules.allowLbPoolMembers,
      suppressedPoolsByEnv.get(env.id) ?? [],
    );

    const usedKeys = new Set<string>();
    let monitoredComponentCount = 0;
    const rollupNodes: RollupComponentInput[] = [];

    const pushSummaryNode = (nodeKey: string, cmdbItem: typeof cmdbItems.$inferSelect | null) => {
      if (usedKeys.has(nodeKey)) return;
      usedKeys.add(nodeKey);
      const saved = savedByKey.get(nodeKey);
      const bindingRow = envBindings?.get(nodeKey);
      const binding: CentreonBinding = bindingRow
        ? {
            mode: bindingRow.mode as CentreonBinding['mode'],
            hostId: bindingRow.hostId,
            hostName: bindingRow.hostName,
            serviceIds: (bindingRow.serviceIds as number[]) ?? [],
            serviceNames: (bindingRow.serviceNames as string[]) ?? [],
            checkTargets: bindingRow.checkTargets as CentreonCheckTarget[],
          }
        : defaultBinding;

      const health = buildComponentHealth(
        {
          name: cmdbItem?.name ?? saved?.label ?? nodeKey,
          fqdn: cmdbItem?.fqdn ?? null,
          ipAddress: cmdbItem?.ipAddress ?? null,
          sysClassName: cmdbItem?.sysClassName,
          attributes: cmdbItem?.attributes as Record<string, unknown> | null | undefined,
        },
        binding,
        cacheIndex,
        centreonCfg,
        false,
        monitoringRules,
      );
      if (health.hostId !== null || health.services.length > 0) monitoredComponentCount += 1;

      const poolMembership = resolvePoolMembership(
        saved,
        cmdbItem?.sysClassName,
        derivedPools.autoGroupIdsByMemberSysId.get(nodeKey),
      );
      rollupNodes.push({
        id: nodeKey,
        label: saved?.label ?? cmdbItem?.name ?? nodeKey,
        status: health.status,
        impact: (saved?.impact as 'critical' | 'informational') ?? 'critical',
        inDowntime: health.inDowntime,
        acknowledged: health.acknowledged,
        redundancyGroupId: poolMembership.redundancyGroupId,
        redundancyGroupIds: poolMembership.redundancyGroupIds,
        isDataInterface: cmdbItem?.kind === 'data_interface',
        sharedHostId:
          health.matchedBy === 'auto_shared_host' ? (health.hostId ?? undefined) : undefined,
        services: health.services,
      });
    };

    for (const sysId of traversed.componentSysIds) {
      if (derivedPools.poolSysIds.has(sysId)) continue;
      const item = cmdbBySysId.get(sysId);
      if (!item || !isCmdbItemVisibleOnDiagram(item, schema)) continue;
      pushSummaryNode(item.sysId, item);
    }

    for (const saved of envSavedNodes) {
      if (usedKeys.has(saved.nodeKey)) continue;
      pushSummaryNode(
        saved.nodeKey,
        saved.cmdbItemId ? (cmdbById.get(saved.cmdbItemId) ?? null) : null,
      );
    }

    if (env.kind === 'business_app' && rollupNodes.length === 0) {
      const isManuallyBound = Boolean(envBindings?.has(env.sysId));
      const isAutoMatched = autoMatchHostIndexed(env, cacheIndex, centreonCfg.autoMatch) !== null;
      if (isManuallyBound || isAutoMatched) pushSummaryNode(env.sysId, env);
    }

    const rollup = computeHealthRollup(rollupNodes, derivedPools.mergedGroups, {
      downtimeSuppressesCritical: centreonCfg.downtimeSuppressesCritical,
    });
    const summary: EnvironmentHealthSummary = {
      status: rollup.status,
      inDowntime: rollup.inDowntime,
      acknowledged: rollup.acknowledged,
      degraded: rollup.degraded,
      componentCount: rollupNodes.length,
      monitoredComponentCount,
    };
    result.set(env.id, summary);
    nextCacheMap.set(env.id, summary);
  }

  // Skip caching when data changed while this batch was being computed
  if (versionAtStart === cacheVersion) {
    healthSummaryCache = {
      expiresAt: Date.now() + HEALTH_BATCH_CACHE_TTL_MS,
      byEnvId: nextCacheMap,
    };
  }
  return result;
}
