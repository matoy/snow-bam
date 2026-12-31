import crypto from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import {
  LB_SERVICE_CLASS,
  classifyCmdbItem,
  extractDeviceType,
  matchesClassFilterList,
  resolveEffectiveCmdbSchema,
  type AppScope,
  type CmdbRelationRule,
  type CmdbSchemaConfig,
  type RedundancyGroup,
} from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import {
  cmdbItems,
  cmdbRelations,
  type diagramNodes,
  domainApplications,
  teamApplications,
  teams,
} from '../../db/schema.js';
import { getServiceNowConfig } from '../settings.service.js';

export function pushToMapArray<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

export async function getAppScopeByAppItemId(appItemId: string | null): Promise<AppScope> {
  if (!appItemId) return { domainIds: [], teamIds: [], teamDomainIds: [] };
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

export interface TraversedCmdbEdge {
  id: string;
  sourceSysId: string;
  targetSysId: string;
  relationType: string;
  edgeLabel: string | null;
  edgeStyle: 'solid' | 'dashed';
}

export interface RelationAdjacencyIndex {
  byParent: Map<string, Array<typeof cmdbRelations.$inferSelect>>;
  byChild: Map<string, Array<typeof cmdbRelations.$inferSelect>>;
}

export function diagramRelationTypes(schema: CmdbSchemaConfig): string[] {
  return Array.from(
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
}

export function buildRelationAdjacency(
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

export function isCmdbItemVisibleOnDiagram(
  item: typeof cmdbItems.$inferSelect,
  schema: CmdbSchemaConfig,
): boolean {
  if (item.operationalStatus?.trim().toLowerCase() === 'retired') return false;
  if (item.kind === 'data_interface') return false;
  const deviceType = extractDeviceType(item.attributes as Record<string, unknown> | null);
  return classifyCmdbItem(item.sysClassName, item.category, schema, deviceType).showOnDiagram;
}

export function deterministicUuid(seed: string): string {
  const hex = crypto.createHash('sha256').update(seed).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export interface DerivedCmdbHaPools {
  poolSysIds: Set<string>;
  groupByPoolSysId: Map<string, RedundancyGroup>;
  autoGroupIdByMemberSysId: Map<string, string>;
  autoGroupIdsByMemberSysId: Map<string, string[]>;
  mergedGroups: RedundancyGroup[];
}

export function resolvePoolMembership(
  saved:
    | Pick<
        typeof diagramNodes.$inferSelect,
        'redundancyGroupId' | 'redundancyGroupIds' | 'poolMembershipOverride'
      >
    | Partial<
        Pick<
          typeof diagramNodes.$inferSelect,
          'redundancyGroupId' | 'redundancyGroupIds' | 'poolMembershipOverride'
        >
      >
    | undefined,
  sysClassName: string | undefined,
  autoIds: string | string[] | undefined,
) {
  const normalizedAutoIds = Array.isArray(autoIds)
    ? Array.from(new Set(autoIds.filter(Boolean)))
    : autoIds
      ? [autoIds]
      : [];
  const savedIds =
    Array.isArray(saved?.redundancyGroupIds) && saved.redundancyGroupIds.length > 0
      ? Array.from(new Set(saved.redundancyGroupIds.filter(Boolean)))
      : saved?.redundancyGroupId
        ? [saved.redundancyGroupId]
        : [];
  // Older layouts stored a null for LB services even when the user never set a pool.
  const poolMembershipOverride =
    saved?.poolMembershipOverride ??
    Boolean(saved && (savedIds.length > 0 || sysClassName !== LB_SERVICE_CLASS));
  const effectiveIds = poolMembershipOverride ? savedIds : normalizedAutoIds;
  return {
    autoRedundancyGroupId: normalizedAutoIds[0] ?? null,
    autoRedundancyGroupIds: normalizedAutoIds,
    poolMembershipOverride,
    redundancyGroupId: effectiveIds[0] ?? null,
    redundancyGroupIds: effectiveIds,
  };
}

export function deriveCmdbHaPools(
  envItemId: string,
  traversed: { componentSysIds: Set<string>; componentEdges: TraversedCmdbEdge[] },
  cmdbBySysId: Map<string, typeof cmdbItems.$inferSelect>,
  savedGroups: RedundancyGroup[],
  schema: CmdbSchemaConfig,
  allowLbPoolMembers = true,
  suppressedCmdbPoolSysIds: Iterable<string> = [],
): DerivedCmdbHaPools {
  const poolSysIds = new Set<string>();
  const suppressedSet = new Set(suppressedCmdbPoolSysIds);
  const groupByPoolSysId = new Map<string, RedundancyGroup>();
  const autoGroupIdByMemberSysId = new Map<string, string>();
  const autoGroupIdsByMemberSysId = new Map<string, string[]>();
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
    if (suppressedSet.has(sysId)) continue;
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
        serviceChecks: [],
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
      if (!poolSysIds.has(edge.sourceSysId) || poolSysIds.has(edge.targetSysId)) continue;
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
      if (targetKind === 'ha_pool') continue;
      if (
        targetItem.sysClassName === LB_SERVICE_CLASS
          ? !allowLbPoolMembers
          : targetKind === 'load_balancer'
      )
        continue;
      if (!autoGroupIdByMemberSysId.has(edge.targetSysId)) {
        autoGroupIdByMemberSysId.set(edge.targetSysId, group.id);
      }
      const existingIds = autoGroupIdsByMemberSysId.get(edge.targetSysId);
      if (existingIds) {
        if (!existingIds.includes(group.id)) existingIds.push(group.id);
      } else {
        autoGroupIdsByMemberSysId.set(edge.targetSysId, [group.id]);
      }
    }
  }

  return {
    poolSysIds,
    groupByPoolSysId,
    autoGroupIdByMemberSysId,
    autoGroupIdsByMemberSysId,
    mergedGroups,
  };
}

export function traverseEnvironmentCmdbGraph(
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
  const isFallbackBusinessApp = cmdbBySysId.get(envSysId)?.kind === 'business_app';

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

  const recordEdge = (
    rule: CmdbRelationRule,
    relId: string,
    sourceSysId: string,
    targetSysId: string,
    relationType: string,
  ) => {
    const key = `${sourceSysId}->${targetSysId}:${relationType}`;
    if (!seenEdge.has(key)) {
      seenEdge.add(key);
      componentEdges.push({
        id: relId,
        sourceSysId,
        targetSysId,
        relationType,
        edgeLabel: rule.edgeLabel?.trim() || null,
        edgeStyle: rule.edgeStyle,
      });
    }
    if (!parentByChildSysId.has(targetSysId)) parentByChildSysId.set(targetSysId, sourceSysId);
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
          if (!matchesFromTo(rule, seedSysId, rel.childSysId)) continue;
          nextIds.push(rel.childSysId);
          if (recordEdges) recordEdge(rule, rel.id, seedSysId, rel.childSysId, rel.relationType);
        }
      }
      if (rule.direction === 'child_to_parent' || rule.direction === 'both') {
        for (const rel of adjacency.byChild.get(seedSysId) ?? []) {
          if (rel.relationType !== rule.relationType) continue;
          if (!matchesFromTo(rule, seedSysId, rel.parentSysId)) continue;
          nextIds.push(rel.parentSysId);
          if (recordEdges) recordEdge(rule, rel.id, seedSysId, rel.parentSysId, rel.relationType);
        }
      }
    }
    return nextIds;
  };

  let frontier: string[] = [];
  for (const id of expandSeed(envSysId, envToCompRules, false)) {
    if (!componentSysIds.has(id)) {
      componentSysIds.add(id);
      frontier.push(id);
    }
  }

  for (let depth = 0; depth < schema.maxTraversalDepth && frontier.length > 0; depth += 1) {
    const nextFrontier: string[] = [];
    for (const seedId of frontier) {
      for (const targetId of expandSeed(seedId, compToCompRules, true)) {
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
