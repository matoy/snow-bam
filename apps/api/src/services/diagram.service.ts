import crypto from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import {
  canEditApp,
  canUseManualDowntimeWindow,
  classifyCmdbItem,
  computeHealthRollup,
  extractDeviceType,
  inferIconKey,
  matchesClassFilterList,
  requiresOwnerCoordinationSafeguard,
  resolveEffectiveCmdbSchema,
  worstStatus,
  type AppScope,
  type AuthUser,
  type CentreonBinding,
  type CentreonConfig,
  type CentreonServiceCheck,
  type CmdbItemKind,
  type CmdbRelationRule,
  type CmdbSchemaConfig,
  type ComponentHealth,
  type DiagramAnnotation,
  type DiagramEdge,
  type DiagramNode,
  type EnvironmentDiagramResponse,
  type HealthStatus,
  type IconKey,
  type RedundancyGroup,
} from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  centreonStatusCache,
  cmdbItems,
  cmdbRelations,
  componentCentreonBindings,
  diagramAnnotations,
  diagramEdges,
  diagramNodes,
  diagramRedundancyGroups,
  domainApplications,
  environmentDiagrams,
  teamApplications,
  teams,
} from '../db/schema.js';
import {
  getCentreonConfig,
  getChangePolicyConfig,
  getServiceNowConfig,
} from './settings.service.js';
import { buildCentreonDeepLink } from '../connectors/centreon/live.js';

function normalizeMatchToken(value: string, cfg: CentreonConfig['autoMatch']): string {
  let out = value.trim();
  if (cfg.stripFqdnDomain && out.includes('.') && !/^\d{1,3}(\.\d{1,3}){3}$/.test(out)) {
    out = out.split('.')[0] ?? out;
  }
  if (cfg.caseInsensitive) out = out.toLowerCase();
  return out;
}

type CacheRow = typeof centreonStatusCache.$inferSelect;

export interface CentreonCacheIndex {
  byHostId: Map<number, CacheRow>;
  byToken: Map<string, CacheRow>;
}

/**
 * Builds an O(1) lookup index over cached Centreon hosts keyed by normalized target fields
 * while preserving first-match priority order.
 */
export function buildCentreonCacheIndex(
  cacheRows: CacheRow[],
  cfg: CentreonConfig['autoMatch'],
): CentreonCacheIndex {
  const byHostId = new Map<number, CacheRow>();
  const byToken = new Map<string, CacheRow>();

  for (const host of cacheRows) {
    byHostId.set(host.hostId, host);
    if (!cfg.enabled) continue;
    for (const field of cfg.targetFields) {
      let raw: string | null = null;
      if (field === 'name') raw = host.hostName;
      else if (field === 'alias') raw = host.hostAlias;
      else if (field === 'address') raw = host.hostAddress;
      if (!raw) continue;
      const token = normalizeMatchToken(raw, cfg);
      if (token && !byToken.has(token)) {
        byToken.set(token, host);
      }
    }
  }

  return { byHostId, byToken };
}

export function autoMatchHostIndexed(
  item: { name: string; fqdn: string | null; ipAddress: string | null },
  index: CentreonCacheIndex,
  cfg: CentreonConfig['autoMatch'],
): CacheRow | null {
  if (!cfg.enabled) return null;

  for (const field of cfg.sourceFields) {
    let raw: string | null = null;
    if (field === 'name') raw = item.name;
    else if (field === 'fqdn') raw = item.fqdn;
    else if (field === 'ip_address') raw = item.ipAddress;
    if (!raw) continue;
    const token = normalizeMatchToken(raw, cfg);
    if (!token) continue;
    const found = index.byToken.get(token);
    if (found) return found;
  }
  return null;
}

export function autoMatchHost(
  item: { name: string; fqdn: string | null; ipAddress: string | null },
  cacheRows: CacheRow[],
  cfg: CentreonConfig['autoMatch'],
): CacheRow | null {
  if (!cfg.enabled) return null;
  return autoMatchHostIndexed(item, buildCentreonCacheIndex(cacheRows, cfg), cfg);
}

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

export function invalidateHealthSummaryCache(): void {
  healthSummaryCache = null;
}

function buildComponentHealth(
  node: {
    name: string;
    fqdn: string | null;
    ipAddress: string | null;
  },
  binding: CentreonBinding,
  cacheIndex: CentreonCacheIndex,
  centreonCfg: CentreonConfig,
  includeDeepLinks = true,
): ComponentHealth {
  if (binding.mode === 'none') {
    return {
      status: 'UNMONITORED',
      hostId: null,
      hostName: null,
      hostStatus: null,
      output: null,
      inDowntime: false,
      acknowledged: false,
      matchedBy: 'none',
      services: [],
      lastSyncedAt: null,
      deepLink: null,
    };
  }

  let matched: CacheRow | null = null;
  let matchedBy: ComponentHealth['matchedBy'] = 'none';

  if ((binding.mode === 'host' || binding.mode === 'services') && binding.hostId) {
    matched = cacheIndex.byHostId.get(binding.hostId) ?? null;
    matchedBy = binding.mode === 'services' ? 'manual_services' : 'manual_host';
  } else {
    matched = autoMatchHostIndexed(node, cacheIndex, centreonCfg.autoMatch);
    matchedBy = matched ? 'auto_match' : 'none';
  }

  if (!matched) {
    return {
      status: 'UNMONITORED',
      hostId: binding.hostId,
      hostName: binding.hostName,
      hostStatus: null,
      output: null,
      inDowntime: false,
      acknowledged: false,
      matchedBy,
      services: [],
      lastSyncedAt: null,
      deepLink: null,
    };
  }

  const allServices = (matched.servicesJson as CentreonServiceCheck[]) ?? [];
  const selectedServices =
    binding.mode === 'services' && binding.serviceIds.length > 0
      ? allServices.filter((s) => binding.serviceIds.includes(s.serviceId))
      : allServices;

  const statuses: HealthStatus[] = [];
  if (binding.mode !== 'services') {
    statuses.push(matched.hostStatus as HealthStatus);
  }
  for (const s of selectedServices) {
    statuses.push(s.status);
  }

  const status = worstStatus(statuses);
  const inDowntime =
    (binding.mode !== 'services' && matched.inDowntime) ||
    selectedServices.some((s) => s.inDowntime);
  const acknowledged =
    (binding.mode !== 'services' && matched.acknowledged) ||
    selectedServices.some((s) => s.acknowledged);

  const dynamicHostDeepLink =
    includeDeepLinks && centreonCfg.baseUrl.trim()
      ? buildCentreonDeepLink(centreonCfg, { hostName: matched.hostName, hostId: matched.hostId })
      : null;

  const servicesWithFreshLinks =
    includeDeepLinks && centreonCfg.baseUrl.trim()
      ? selectedServices.map((s) => ({
          ...s,
          deepLink:
            buildCentreonDeepLink(centreonCfg, {
              hostName: matched.hostName,
              hostId: matched.hostId,
              serviceId: s.serviceId,
              serviceName: s.name,
            }) ?? s.deepLink,
        }))
      : selectedServices;

  return {
    status,
    hostId: matched.hostId,
    hostName: matched.hostName,
    hostStatus: matched.hostStatus as HealthStatus,
    output: matched.output,
    inDowntime,
    acknowledged,
    matchedBy,
    services: servicesWithFreshLinks,
    lastSyncedAt: matched.lastSyncedAt.toISOString(),
    deepLink: dynamicHostDeepLink ?? matched.deepLink,
  };
}

export async function getAppScopeByAppItemId(appItemId: string | null): Promise<AppScope> {
  if (!appItemId) {
    return { domainIds: [], teamIds: [], teamDomainIds: [] };
  }
  const db = getDb();
  const [domRows, teamRows] = await Promise.all([
    db
      .select({ domainId: domainApplications.domainId })
      .from(domainApplications)
      .where(eq(domainApplications.appItemId, appItemId)),
    db
      .select({ teamId: teamApplications.teamId, domainId: teams.domainId })
      .from(teamApplications)
      .innerJoin(teams, eq(teams.id, teamApplications.teamId))
      .where(eq(teamApplications.appItemId, appItemId)),
  ]);

  return {
    domainIds: domRows.map((r) => r.domainId),
    teamIds: teamRows.map((r) => r.teamId),
    teamDomainIds: teamRows.map((r) => r.domainId),
  };
}

export async function findParentBusinessAppForEnv(envSysId: string) {
  const db = getDb();
  const snowCfg = await getServiceNowConfig();
  const schema = resolveEffectiveCmdbSchema(snowCfg);
  const appToEnvRules = schema.relations.filter(
    (r) => r.enabled && r.role === 'app_to_environment',
  );
  const relTypes = Array.from(new Set(appToEnvRules.map((r) => r.relationType).filter(Boolean)));
  if (relTypes.length === 0) return null;

  const [childRels, parentRels] = await Promise.all([
    db
      .select()
      .from(cmdbRelations)
      .where(
        and(eq(cmdbRelations.childSysId, envSysId), inArray(cmdbRelations.relationType, relTypes)),
      ),
    db
      .select()
      .from(cmdbRelations)
      .where(
        and(eq(cmdbRelations.parentSysId, envSysId), inArray(cmdbRelations.relationType, relTypes)),
      ),
  ]);

  let parentSysId: string | undefined;
  for (const r of childRels) {
    if (
      appToEnvRules.some(
        (rule) =>
          rule.relationType === r.relationType &&
          (rule.direction === 'parent_to_child' || rule.direction === 'both'),
      )
    ) {
      parentSysId = r.parentSysId;
      break;
    }
  }
  if (!parentSysId) {
    for (const r of parentRels) {
      if (
        appToEnvRules.some(
          (rule) =>
            rule.relationType === r.relationType &&
            (rule.direction === 'child_to_parent' || rule.direction === 'both'),
        )
      ) {
        parentSysId = r.childSysId;
        break;
      }
    }
  }
  if (!parentSysId) return null;

  const [app] = await db.select().from(cmdbItems).where(eq(cmdbItems.sysId, parentSysId)).limit(1);
  return app ?? null;
}

export async function getEnvironmentAppScope(envItemId: string): Promise<{
  env: typeof cmdbItems.$inferSelect;
  app: typeof cmdbItems.$inferSelect | null;
  scope: AppScope;
} | null> {
  const db = getDb();
  const [env] = await db.select().from(cmdbItems).where(eq(cmdbItems.id, envItemId)).limit(1);
  if (!env) return null;
  if (env.kind === 'business_app') {
    const scope = await getAppScopeByAppItemId(env.id);
    return { env, app: env, scope };
  }
  const app = await findParentBusinessAppForEnv(env.sysId);
  const scope = await getAppScopeByAppItemId(app?.id ?? null);
  return { env, app, scope };
}

function pushToMapArray<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

interface TraversedCmdbEdge {
  id: string;
  sourceSysId: string;
  targetSysId: string;
  relationType: string;
  edgeLabel: string | null;
  edgeStyle: 'solid' | 'dashed';
}

interface RelationAdjacencyIndex {
  byParent: Map<string, Array<typeof cmdbRelations.$inferSelect>>;
  byChild: Map<string, Array<typeof cmdbRelations.$inferSelect>>;
}

function buildRelationAdjacency(
  relRows: Array<typeof cmdbRelations.$inferSelect>,
): RelationAdjacencyIndex {
  const byParent = new Map<string, Array<typeof cmdbRelations.$inferSelect>>();
  const byChild = new Map<string, Array<typeof cmdbRelations.$inferSelect>>();
  for (const r of relRows) {
    pushToMapArray(byParent, r.parentSysId, r);
    pushToMapArray(byChild, r.childSysId, r);
  }
  return { byParent, byChild };
}

function isCmdbItemVisibleOnDiagram(
  item: typeof cmdbItems.$inferSelect,
  schema: CmdbSchemaConfig,
): boolean {
  if (item.operationalStatus?.trim().toLowerCase() === 'retired') return false;
  if (item.kind === 'data_interface') return false;
  const deviceType = extractDeviceType(item.attributes as Record<string, unknown> | null);
  return classifyCmdbItem(item.sysClassName, item.category, schema, deviceType).showOnDiagram;
}

function deterministicUuid(seed: string): string {
  const hex = crypto.createHash('sha256').update(seed).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

interface DerivedCmdbHaPools {
  poolSysIds: Set<string>;
  groupByPoolSysId: Map<string, RedundancyGroup>;
  autoGroupIdByMemberSysId: Map<string, string>;
  mergedGroups: RedundancyGroup[];
}

/**
 * Automatically derives diagram HA Pools from traversed CMDB CIs whose configured class rule
 * has `kind === 'ha_pool'` (and `showOnDiagram === true`), inferring members directly from
 * `traversed.componentEdges` while preserving user-customized pool metadata and canvas geometry.
 */
function deriveCmdbHaPools(
  envItemId: string,
  traversed: {
    componentSysIds: Set<string>;
    componentEdges: TraversedCmdbEdge[];
  },
  cmdbBySysId: Map<string, typeof cmdbItems.$inferSelect>,
  savedGroups: RedundancyGroup[],
  schema: CmdbSchemaConfig,
): DerivedCmdbHaPools {
  const poolSysIds = new Set<string>();
  const groupByPoolSysId = new Map<string, RedundancyGroup>();
  const autoGroupIdByMemberSysId = new Map<string, string>();

  const savedByPoolSysId = new Map<string, RedundancyGroup>();
  for (const g of savedGroups) {
    if (g.cmdbPoolSysId) savedByPoolSysId.set(g.cmdbPoolSysId, g);
  }

  const mergedGroups: RedundancyGroup[] = [...savedGroups];
  const mergedIds = new Set(savedGroups.map((g) => g.id));

  for (const sysId of traversed.componentSysIds) {
    const item = cmdbBySysId.get(sysId);
    if (!item || item.operationalStatus?.trim().toLowerCase() === 'retired') continue;
    const deviceType = extractDeviceType(item.attributes as Record<string, unknown> | null);
    const classified = classifyCmdbItem(item.sysClassName, item.category, schema, deviceType);
    if (classified.kind !== 'ha_pool' || !classified.showOnDiagram) continue;

    poolSysIds.add(sysId);

    let group = savedByPoolSysId.get(sysId);
    if (!group) {
      group = {
        id: deterministicUuid(`cmdb-ha-pool:${envItemId}:${sysId}`),
        name: item.name,
        minHealthy: 1,
        color: '#0ea5e9',
        positionX: null,
        positionY: null,
        width: null,
        height: null,
        cmdbPoolSysId: sysId,
      };
      if (!mergedIds.has(group.id)) {
        mergedIds.add(group.id);
        mergedGroups.push(group);
      }
    }
    groupByPoolSysId.set(sysId, group);
  }

  if (poolSysIds.size > 0) {
    for (const edge of traversed.componentEdges) {
      if (!poolSysIds.has(edge.sourceSysId)) continue;
      if (poolSysIds.has(edge.targetSysId)) continue;
      if (!traversed.componentSysIds.has(edge.targetSysId)) continue;
      const group = groupByPoolSysId.get(edge.sourceSysId);
      if (!group) continue;

      const targetItem = cmdbBySysId.get(edge.targetSysId);
      if (!targetItem || !isCmdbItemVisibleOnDiagram(targetItem, schema)) continue;
      const targetDeviceType = extractDeviceType(
        targetItem.attributes as Record<string, unknown> | null,
      );
      const targetKind = classifyCmdbItem(
        targetItem.sysClassName,
        targetItem.category,
        schema,
        targetDeviceType,
      ).kind;
      if (targetKind === 'ha_pool' || targetKind === 'load_balancer') continue;

      if (!autoGroupIdByMemberSysId.has(edge.targetSysId)) {
        autoGroupIdByMemberSysId.set(edge.targetSysId, group.id);
      }
    }
  }

  return { poolSysIds, groupByPoolSysId, autoGroupIdByMemberSysId, mergedGroups };
}

/**
 * Walks an environment's CMDB subgraph using the configured schema rules (direction,
 * class filters, max traversal depth) so health rollups and rendered diagrams stay aligned.
 */
function traverseEnvironmentCmdbGraph(
  envSysId: string,
  adjacency: RelationAdjacencyIndex,
  cmdbBySysId: Map<string, typeof cmdbItems.$inferSelect>,
  schema: CmdbSchemaConfig,
): {
  componentSysIds: Set<string>;
  componentEdges: TraversedCmdbEdge[];
  parentByChildSysId: Map<string, string>;
} {
  const enabledRules = schema.relations.filter((r) => r.enabled);
  const envToCompRules = enabledRules.filter((r) => r.role === 'environment_to_component');
  const compToCompRules = enabledRules.filter((r) => r.role === 'component_to_component');

  const componentSysIds = new Set<string>();
  const componentEdges: TraversedCmdbEdge[] = [];
  const parentByChildSysId = new Map<string, string>();
  const seenEdge = new Set<string>();

  const envItem = cmdbBySysId.get(envSysId);
  const isFallbackBusinessApp = envItem?.kind === 'business_app';

  const matchesFromTo = (rule: CmdbRelationRule, fromSysId: string, toSysId: string): boolean => {
    const fromItem = cmdbBySysId.get(fromSysId);
    const toItem = cmdbBySysId.get(toSysId);
    const skipFromCheck =
      fromSysId === envSysId && isFallbackBusinessApp && rule.role === 'environment_to_component';
    if (!skipFromCheck && fromItem && !matchesClassFilterList(fromItem, rule.fromClasses)) {
      return false;
    }
    if (toItem && !matchesClassFilterList(toItem, rule.toClasses)) return false;
    return true;
  };

  const expandSeed = (
    seedSysId: string,
    rules: CmdbRelationRule[],
    recordEdges: boolean,
  ): string[] => {
    const nextIds: string[] = [];
    for (const rule of rules) {
      if (rule.direction === 'parent_to_child' || rule.direction === 'both') {
        for (const rel of adjacency.byParent.get(seedSysId) ?? []) {
          if (rel.relationType !== rule.relationType) continue;
          const targetSysId = rel.childSysId;
          if (!matchesFromTo(rule, seedSysId, targetSysId)) continue;
          nextIds.push(targetSysId);
          if (recordEdges) {
            const key = `${seedSysId}->${targetSysId}:${rel.relationType}`;
            if (!seenEdge.has(key)) {
              seenEdge.add(key);
              componentEdges.push({
                id: rel.id,
                sourceSysId: seedSysId,
                targetSysId,
                relationType: rel.relationType,
                edgeLabel: rule.edgeLabel?.trim() || null,
                edgeStyle: rule.edgeStyle,
              });
            }
            if (!parentByChildSysId.has(targetSysId)) {
              parentByChildSysId.set(targetSysId, seedSysId);
            }
          }
        }
      }
      if (rule.direction === 'child_to_parent' || rule.direction === 'both') {
        for (const rel of adjacency.byChild.get(seedSysId) ?? []) {
          if (rel.relationType !== rule.relationType) continue;
          const targetSysId = rel.parentSysId;
          if (!matchesFromTo(rule, seedSysId, targetSysId)) continue;
          nextIds.push(targetSysId);
          if (recordEdges) {
            const key = `${seedSysId}->${targetSysId}:${rel.relationType}`;
            if (!seenEdge.has(key)) {
              seenEdge.add(key);
              componentEdges.push({
                id: rel.id,
                sourceSysId: seedSysId,
                targetSysId,
                relationType: rel.relationType,
                edgeLabel: rule.edgeLabel?.trim() || null,
                edgeStyle: rule.edgeStyle,
              });
            }
            if (!parentByChildSysId.has(targetSysId)) {
              parentByChildSysId.set(targetSysId, seedSysId);
            }
          }
        }
      }
    }
    return nextIds;
  };

  const level1 = expandSeed(envSysId, envToCompRules, false);
  let frontier: string[] = [];
  for (const id of level1) {
    if (!componentSysIds.has(id)) {
      componentSysIds.add(id);
      frontier.push(id);
    }
  }

  for (let depth = 0; depth < schema.maxTraversalDepth && frontier.length > 0; depth += 1) {
    const nextFrontier: string[] = [];
    for (const seedId of frontier) {
      const discovered = expandSeed(seedId, compToCompRules, true);
      for (const targetId of discovered) {
        if (!componentSysIds.has(targetId) && targetId !== envSysId) {
          componentSysIds.add(targetId);
          nextFrontier.push(targetId);
        }
      }
    }
    frontier = nextFrontier;
  }

  return { componentSysIds, componentEdges, parentByChildSysId };
}

/**
 * Computes health rollups for many environments in a single bulk database pass with O(1)
 * adjacency and Centreon token indexes, backed by a short auto-invalidated memory cache.
 */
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

  const db = getDb();
  const [snowCfg, centreonCfg] = await Promise.all([getServiceNowConfig(), getCentreonConfig()]);
  const schema = resolveEffectiveCmdbSchema(snowCfg);

  const envIds = Array.from(new Set(envItems.map((e) => e.id)));
  const relTypes = Array.from(
    new Set(
      schema.relations
        .filter(
          (r) =>
            r.enabled &&
            (r.role === 'environment_to_component' || r.role === 'component_to_component'),
        )
        .map((r) => r.relationType)
        .filter(Boolean),
    ),
  );

  const [cacheRows, allRelRows, savedNodeRows, groupRows, bindingRows, allCmdbItems] =
    await Promise.all([
      db.select().from(centreonStatusCache),
      relTypes.length > 0
        ? db.select().from(cmdbRelations).where(inArray(cmdbRelations.relationType, relTypes))
        : Promise.resolve([]),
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
    ]);

  const cacheIndex = buildCentreonCacheIndex(cacheRows, centreonCfg.autoMatch);
  const adjacency = buildRelationAdjacency(allRelRows);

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
    const envSavedNodes = savedNodesByEnv.get(env.id) ?? [];
    const savedByKey = new Map(envSavedNodes.map((n) => [n.nodeKey, n]));
    const envBindings = bindingsByEnv.get(env.id);
    const envSavedGroups = groupsByEnv.get(env.id) ?? [];

    const traversed = traverseEnvironmentCmdbGraph(env.sysId, adjacency, cmdbBySysId, schema);
    const allCmdbSysIds = traversed.componentSysIds;
    const derivedPools = deriveCmdbHaPools(env.id, traversed, cmdbBySysId, envSavedGroups, schema);
    const envGroups = derivedPools.mergedGroups;

    const usedKeys = new Set<string>();
    let monitoredComponentCount = 0;
    const rollupNodes: Array<{
      id: string;
      label: string;
      status: HealthStatus;
      impact: 'critical' | 'informational';
      inDowntime: boolean;
      acknowledged: boolean;
      redundancyGroupId: string | null;
      isDataInterface: boolean;
    }> = [];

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
          }
        : defaultBinding;

      const health = buildComponentHealth(
        {
          name: cmdbItem?.name ?? saved?.label ?? nodeKey,
          fqdn: cmdbItem?.fqdn ?? null,
          ipAddress: cmdbItem?.ipAddress ?? null,
        },
        binding,
        cacheIndex,
        centreonCfg,
        false,
      );

      if (health.hostId !== null) {
        monitoredComponentCount += 1;
      }

      rollupNodes.push({
        id: nodeKey,
        label: saved?.label ?? cmdbItem?.name ?? nodeKey,
        status: health.status,
        impact: (saved?.impact as 'critical' | 'informational') ?? 'critical',
        inDowntime: health.inDowntime,
        acknowledged: health.acknowledged,
        redundancyGroupId:
          saved !== undefined
            ? (saved.redundancyGroupId ?? null)
            : (derivedPools.autoGroupIdByMemberSysId.get(nodeKey) ?? null),
        isDataInterface: cmdbItem?.kind === 'data_interface',
      });
    };

    for (const sysId of allCmdbSysIds) {
      if (derivedPools.poolSysIds.has(sysId)) continue;
      const item = cmdbBySysId.get(sysId);
      if (!item || !isCmdbItemVisibleOnDiagram(item, schema)) {
        continue;
      }
      pushSummaryNode(item.sysId, item);
    }

    for (const saved of envSavedNodes) {
      if (usedKeys.has(saved.nodeKey)) continue;
      const item = saved.cmdbItemId ? (cmdbById.get(saved.cmdbItemId) ?? null) : null;
      pushSummaryNode(saved.nodeKey, item);
    }

    // Fallback: Business App directly modeled with no linked infra nodes
    if (env.kind === 'business_app' && rollupNodes.length === 0) {
      const isManuallyBound = Boolean(envBindings?.has(env.sysId));
      const isAutoMatched = autoMatchHostIndexed(env, cacheIndex, centreonCfg.autoMatch) !== null;
      if (isManuallyBound || isAutoMatched) {
        pushSummaryNode(env.sysId, env);
      }
    }

    const rollup = computeHealthRollup(rollupNodes, envGroups, {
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

  healthSummaryCache = {
    expiresAt: Date.now() + HEALTH_BATCH_CACHE_TTL_MS,
    byEnvId: nextCacheMap,
  };

  return result;
}

export async function buildEnvironmentDiagram(
  envItemId: string,
  user: AuthUser,
): Promise<EnvironmentDiagramResponse | null> {
  const resolved = await getEnvironmentAppScope(envItemId);
  if (!resolved) return null;

  const { env, app, scope } = resolved;
  const db = getDb();
  const [snowCfg, centreonCfg, changePolicy] = await Promise.all([
    getServiceNowConfig(),
    getCentreonConfig(),
    getChangePolicyConfig(),
  ]);
  const schema = resolveEffectiveCmdbSchema(snowCfg);

  const [
    metaRows,
    groupRows,
    savedNodeRows,
    savedEdgeRows,
    annotationRows,
    bindingRows,
    cacheRows,
  ] = await Promise.all([
    db
      .select()
      .from(environmentDiagrams)
      .where(eq(environmentDiagrams.environmentItemId, envItemId))
      .limit(1),
    db
      .select()
      .from(diagramRedundancyGroups)
      .where(eq(diagramRedundancyGroups.environmentItemId, envItemId)),
    db.select().from(diagramNodes).where(eq(diagramNodes.environmentItemId, envItemId)),
    db.select().from(diagramEdges).where(eq(diagramEdges.environmentItemId, envItemId)),
    db.select().from(diagramAnnotations).where(eq(diagramAnnotations.environmentItemId, envItemId)),
    db
      .select()
      .from(componentCentreonBindings)
      .where(eq(componentCentreonBindings.environmentItemId, envItemId)),
    db.select().from(centreonStatusCache),
  ]);

  // Discover CMDB subgraph from persisted cmdb_relations using the configured schema rules
  const relTypes = Array.from(
    new Set(
      schema.relations
        .filter(
          (r) =>
            r.enabled &&
            (r.role === 'environment_to_component' || r.role === 'component_to_component'),
        )
        .map((r) => r.relationType)
        .filter(Boolean),
    ),
  );
  const allRelRows =
    relTypes.length > 0
      ? await db.select().from(cmdbRelations).where(inArray(cmdbRelations.relationType, relTypes))
      : [];
  const adjacency = buildRelationAdjacency(allRelRows);

  // First traversal pass discovers candidate sysIds; load their CIs, then re-evaluate class filters
  const prelimTraversal = traverseEnvironmentCmdbGraph(env.sysId, adjacency, new Map(), schema);
  const linkedCmdbItems =
    prelimTraversal.componentSysIds.size > 0
      ? await db
          .select()
          .from(cmdbItems)
          .where(inArray(cmdbItems.sysId, Array.from(prelimTraversal.componentSysIds)))
      : [];

  const thirdPartyItemIds = savedNodeRows
    .filter((n) => n.source === 'cmdb_third_party' && n.cmdbItemId)
    .map((n) => n.cmdbItemId!)
    .filter(Boolean);
  const thirdPartyItems =
    thirdPartyItemIds.length > 0
      ? await db.select().from(cmdbItems).where(inArray(cmdbItems.id, thirdPartyItemIds))
      : [];

  const cmdbBySysId = new Map<string, typeof cmdbItems.$inferSelect>();
  const cmdbById = new Map<string, typeof cmdbItems.$inferSelect>();
  cmdbBySysId.set(env.sysId, env);
  cmdbById.set(env.id, env);
  for (const item of [...linkedCmdbItems, ...thirdPartyItems]) {
    cmdbBySysId.set(item.sysId, item);
    cmdbById.set(item.id, item);
  }
  const finalTraversal = traverseEnvironmentCmdbGraph(env.sysId, adjacency, cmdbBySysId, schema);
  const savedRedundancyGroups: RedundancyGroup[] = groupRows.map((g) => ({
    id: g.id,
    name: g.name,
    minHealthy: g.minHealthy,
    color: g.color,
    positionX: g.positionX ?? null,
    positionY: g.positionY ?? null,
    width: g.width ?? null,
    height: g.height ?? null,
    cmdbPoolSysId: g.cmdbPoolSysId ?? null,
  }));
  const derivedPools = deriveCmdbHaPools(
    envItemId,
    finalTraversal,
    cmdbBySysId,
    savedRedundancyGroups,
    schema,
  );

  const savedByKey = new Map(savedNodeRows.map((n) => [n.nodeKey, n]));
  const bindingByKey = new Map(bindingRows.map((b) => [b.nodeKey, b]));
  const cacheIndex = buildCentreonCacheIndex(cacheRows, centreonCfg.autoMatch);

  const nodes: DiagramNode[] = [];
  const usedKeys = new Set<string>();
  let fallbackIdx = 0;

  const pushNode = (
    nodeKey: string,
    source: DiagramNode['source'],
    cmdbItem: typeof cmdbItems.$inferSelect | null,
    parentNodeKey: string | null,
  ) => {
    if (usedKeys.has(nodeKey)) return;
    usedKeys.add(nodeKey);

    const saved = savedByKey.get(nodeKey);
    const bindingRow = bindingByKey.get(nodeKey);
    const binding: CentreonBinding = bindingRow
      ? {
          mode: bindingRow.mode as CentreonBinding['mode'],
          hostId: bindingRow.hostId,
          hostName: bindingRow.hostName,
          serviceIds: (bindingRow.serviceIds as number[]) ?? [],
          serviceNames: (bindingRow.serviceNames as string[]) ?? [],
        }
      : { mode: 'auto', hostId: null, hostName: null, serviceIds: [], serviceNames: [] };

    const attrs = (cmdbItem?.attributes as Record<string, unknown> | undefined) ?? {};
    const deviceType = extractDeviceType(attrs);
    const isStack = Boolean(attrs.is_stack);
    const inferredIcon = inferIconKey({
      sysClassName: cmdbItem?.sysClassName ?? saved?.externalKind ?? null,
      category: cmdbItem?.category ?? null,
      deviceType,
      manufacturer: cmdbItem?.manufacturer ?? null,
      name: cmdbItem?.name ?? saved?.label ?? null,
      os: cmdbItem?.os ?? null,
      isExternal: source === 'external',
      isStack,
    });
    const customIcon = (saved?.customIconKey as IconKey | null) ?? null;

    const health = buildComponentHealth(
      {
        name: cmdbItem?.name ?? saved?.label ?? nodeKey,
        fqdn: cmdbItem?.fqdn ?? null,
        ipAddress: cmdbItem?.ipAddress ?? null,
      },
      binding,
      cacheIndex,
      centreonCfg,
      true,
    );

    const col = fallbackIdx % 4;
    const row = Math.floor(fallbackIdx / 4);
    fallbackIdx += 1;

    const kind: CmdbItemKind =
      source === 'external'
        ? 'external'
        : cmdbItem
          ? classifyCmdbItem(cmdbItem.sysClassName, cmdbItem.category, schema, deviceType).kind
          : 'generic_ci';

    const defaultShared =
      source === 'cmdb_third_party' ||
      kind === 'network_device' ||
      kind === 'load_balancer' ||
      kind === 'vpn';

    nodes.push({
      id: saved?.id ?? cmdbItem?.id ?? crypto.randomUUID(),
      nodeKey,
      source,
      cmdbItemId: cmdbItem?.id ?? null,
      sysId: cmdbItem?.sysId ?? null,
      sysClassName: cmdbItem?.sysClassName ?? null,
      kind,
      label: saved?.label ?? cmdbItem?.name ?? nodeKey,
      subtitle:
        saved?.subtitle ?? deviceType ?? cmdbItem?.category ?? cmdbItem?.sysClassName ?? null,
      description: saved?.description ?? cmdbItem?.description ?? null,
      fqdn: cmdbItem?.fqdn ?? null,
      ipAddress: cmdbItem?.ipAddress ?? null,
      category: cmdbItem?.category ?? null,
      manufacturer: cmdbItem?.manufacturer ?? null,
      operationalStatus: cmdbItem?.operationalStatus ?? null,
      ownedBy: cmdbItem?.ownedBy ?? null,
      supportGroup: cmdbItem?.supportGroup ?? null,
      iconKey: customIcon ?? inferredIcon,
      customIconKey: customIcon,
      impact: (saved?.impact as 'critical' | 'informational') ?? 'critical',
      redundancyGroupId:
        saved !== undefined
          ? (saved.redundancyGroupId ?? null)
          : (derivedPools.autoGroupIdByMemberSysId.get(nodeKey) ?? null),
      positionX: saved?.positionX ?? 120 + col * 280,
      positionY: saved?.positionY ?? 80 + row * 170,
      parentNodeKey: saved?.parentNodeKey ?? parentNodeKey,
      isSharedOrNetwork: saved?.isSharedOrNetwork ?? defaultShared,
      attributes: (cmdbItem?.attributes as Record<string, unknown>) ?? {},
      snowDeepLink: cmdbItem?.snowDeepLink ?? null,
      binding,
      health,
    });
  };

  // Map parent for nested components discovered during schema traversal
  const parentByChildSysId = finalTraversal.parentByChildSysId;

  for (const sysId of finalTraversal.componentSysIds) {
    if (derivedPools.poolSysIds.has(sysId)) continue; // Rendered as HA Pool container node
    const item = cmdbBySysId.get(sysId);
    if (!item || !isCmdbItemVisibleOnDiagram(item, schema)) {
      continue; // Hidden classes (e.g. data interfaces) and retired CIs never shown on env canvas
    }
    pushNode(item.sysId, 'cmdb', item, parentByChildSysId.get(item.sysId) ?? null);
  }

  for (const saved of savedNodeRows) {
    if (usedKeys.has(saved.nodeKey)) continue;
    const item = saved.cmdbItemId ? (cmdbById.get(saved.cmdbItemId) ?? null) : null;
    pushNode(
      saved.nodeKey,
      saved.source as DiagramNode['source'],
      item,
      saved.parentNodeKey ?? null,
    );
  }

  // Fallback: if modeling a Business App directly with no linked infra nodes,
  // include the Business App itself when bound or auto-matched in Centreon.
  if (env.kind === 'business_app' && nodes.length === 0) {
    const isManuallyBound = bindingByKey.has(env.sysId);
    const isAutoMatched = autoMatchHostIndexed(env, cacheIndex, centreonCfg.autoMatch) !== null;
    if (isManuallyBound || isAutoMatched) {
      pushNode(env.sysId, 'cmdb', env, null);
    }
  }

  // Edges: CMDB edges (minus user-suppressed ones) + manual edges
  const suppressedEdges = savedEdgeRows
    .filter((e) => e.source === 'cmdb_hidden')
    .map((e) => ({
      sourceNodeKey: e.sourceNodeKey,
      targetNodeKey: e.targetNodeKey,
      relationType: e.relationType ?? null,
    }));
  const hiddenCmdbExact = new Set(
    suppressedEdges.map((s) => `${s.sourceNodeKey}->${s.targetNodeKey}:${s.relationType ?? ''}`),
  );
  const hiddenCmdbAny = new Set(
    suppressedEdges
      .filter((s) => !s.relationType)
      .map((s) => `${s.sourceNodeKey}->${s.targetNodeKey}`),
  );

  const edges: DiagramEdge[] = [];
  const seenEdge = new Set<string>();
  const addEdge = (edge: DiagramEdge) => {
    const key = `${edge.sourceNodeKey}->${edge.targetNodeKey}:${edge.relationType ?? edge.label ?? ''}`;
    if (seenEdge.has(key)) return;
    seenEdge.add(key);
    edges.push(edge);
  };

  const redundancyGroups: RedundancyGroup[] = derivedPools.mergedGroups;
  const poolNodeKeys = new Set(redundancyGroups.map((g) => `pool-${g.id}`));
  const validEndpointKeys = new Set<string>([...usedKeys, ...poolNodeKeys]);

  for (const te of finalTraversal.componentEdges) {
    const srcPool = derivedPools.groupByPoolSysId.get(te.sourceSysId);
    const tgtPool = derivedPools.groupByPoolSysId.get(te.targetSysId);
    const sourceKey = srcPool ? `pool-${srcPool.id}` : te.sourceSysId;
    const targetKey = tgtPool ? `pool-${tgtPool.id}` : te.targetSysId;

    // Skip redundant pool -> member edges for auto-derived HA Pool members
    if (srcPool && derivedPools.autoGroupIdByMemberSysId.get(te.targetSysId) === srcPool.id) {
      continue;
    }
    if (tgtPool && derivedPools.autoGroupIdByMemberSysId.get(te.sourceSysId) === tgtPool.id) {
      continue;
    }
    if (!validEndpointKeys.has(sourceKey) || !validEndpointKeys.has(targetKey)) continue;
    const exactKey = `${sourceKey}->${targetKey}:${te.relationType}`;
    const anyKey = `${sourceKey}->${targetKey}`;
    if (hiddenCmdbExact.has(exactKey) || hiddenCmdbAny.has(anyKey)) continue;
    addEdge({
      id: te.id,
      sourceNodeKey: sourceKey,
      targetNodeKey: targetKey,
      label: te.edgeLabel,
      relationType: te.relationType,
      source: 'cmdb',
      style: te.edgeStyle,
    });
  }

  for (const e of savedEdgeRows) {
    if (e.source === 'cmdb_hidden') continue;
    if (validEndpointKeys.has(e.sourceNodeKey) && validEndpointKeys.has(e.targetNodeKey)) {
      addEdge({
        id: e.id,
        sourceNodeKey: e.sourceNodeKey,
        targetNodeKey: e.targetNodeKey,
        label: e.label,
        relationType: e.relationType,
        source: e.source as 'cmdb' | 'manual',
        style: (e.style as 'solid' | 'dashed') ?? 'solid',
      });
    }
  }

  const annotations: DiagramAnnotation[] = annotationRows.map((a) => ({
    id: a.id,
    kind: a.kind as 'note' | 'zone',
    title: a.title,
    content: a.content,
    color: a.color,
    positionX: a.positionX,
    positionY: a.positionY,
    width: a.width,
    height: a.height,
  }));

  const rollup = computeHealthRollup(
    nodes.map((n) => ({
      id: n.nodeKey,
      label: n.label,
      status: n.health.status,
      impact: n.impact,
      inDowntime: n.health.inDowntime,
      acknowledged: n.health.acknowledged,
      redundancyGroupId: n.redundancyGroupId,
      isDataInterface: n.kind === 'data_interface',
    })),
    redundancyGroups,
    { downtimeSuppressesCritical: centreonCfg.downtimeSuppressesCritical },
  );

  const meta = metaRows[0];
  const canEdit = canEditApp(user, scope);
  const requiresSafeguard =
    changePolicy.alwaysRequireSafeguard || requiresOwnerCoordinationSafeguard(user, scope);

  return {
    environment: {
      id: env.id,
      sysId: env.sysId,
      name: env.name,
      businessAppId: app?.id ?? null,
      businessAppSysId: app?.sysId ?? null,
      businessAppName: app?.name ?? null,
      snowDeepLink: env.snowDeepLink,
      environmentType: env.environmentName,
      ownedBy: env.ownedBy ?? app?.ownedBy ?? null,
      ownedByEmail: env.ownedByEmail ?? app?.ownedByEmail ?? null,
      supportGroup: env.supportGroup ?? app?.supportGroup ?? null,
      lastCmdbSyncAt: meta?.lastCmdbSyncAt?.toISOString() ?? null,
      lastCentreonSyncAt: meta?.lastCentreonSyncAt?.toISOString() ?? null,
    },
    canEdit,
    requiresSafeguardForDowntime: requiresSafeguard,
    manualDowntimeAllowed: canUseManualDowntimeWindow(user, scope, changePolicy.requireApprovedChg),
    hasLayoutSaved: Boolean(meta?.hasLayoutSaved),
    health: rollup,
    redundancyGroups,
    nodes,
    edges,
    suppressedEdges,
    annotations,
  };
}
