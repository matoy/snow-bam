import crypto from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import {
  DiagramMonitoringOverridesSchema,
  LB_SERVICE_CLASS,
  canEditApp,
  canUseManualDowntimeWindow,
  classifyCmdbItem,
  computeHealthRollup,
  extractDeviceType,
  inferIconKey,
  requiresOwnerCoordinationSafeguard,
  resolveEffectiveCmdbSchema,
  type AuthUser,
  type AppScope,
  type CentreonBinding,
  type CentreonCheckTarget,
  type DiagramMonitoringOverrides,
  type CmdbItemKind,
  type DiagramAnnotation,
  type DiagramEdge,
  type DiagramNode,
  type EnvironmentDiagramResponse,
  type IconKey,
  type RedundancyGroup,
} from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import {
  cmdbItems,
  componentCentreonBindings,
  diagramAnnotations,
  diagramEdges,
  diagramNodes,
  diagramRedundancyGroups,
  environmentDiagrams,
} from '../../db/schema.js';
import {
  getCentreonConfig,
  getChangePolicyConfig,
  getServiceNowConfig,
} from '../settings.service.js';
import { autoMatchHostIndexed, buildComponentHealth } from './matching.js';
import {
  KeyedCache,
  getCentreonCacheIndex,
  getRelationAdjacency,
  onDiagramReferenceCacheClear,
} from './reference-cache.js';
import {
  deriveCmdbHaPools,
  diagramRelationTypes,
  getEnvironmentAppScope,
  isCmdbItemVisibleOnDiagram,
  resolvePoolMembership,
  traverseEnvironmentCmdbGraph,
} from './scope.js';

export interface BuildEnvironmentDiagramOptions {
  ignoreSavedCustomizations?: boolean;
  resetCentreonBindings?: boolean;
  monitoringOverrides?: DiagramMonitoringOverrides;
}

type UserIndependentDiagram = Omit<
  EnvironmentDiagramResponse,
  'canEdit' | 'requiresSafeguardForDowntime' | 'manualDowntimeAllowed'
>;
interface BuiltDiagram {
  response: UserIndependentDiagram;
  scope: AppScope;
  /** Lazily memoized JSON of the heavy, user-independent tail of the response. */
  tailJson?: string;
}

const diagramCache = new KeyedCache<BuiltDiagram | null>(256);
onDiagramReferenceCacheClear(() => diagramCache.clear());

function splitForUser(
  built: BuiltDiagram,
  user: AuthUser,
  scope: AppScope,
  changePolicy: Awaited<ReturnType<typeof getChangePolicyConfig>>,
) {
  const {
    health,
    redundancyGroups,
    nodes,
    edges,
    suppressedEdges,
    suppressedCmdbPoolSysIds,
    annotations,
    ...shared
  } = built.response;
  return {
    head: {
      ...shared,
      canEdit: canEditApp(user, scope),
      requiresSafeguardForDowntime:
        changePolicy.alwaysRequireSafeguard || requiresOwnerCoordinationSafeguard(user, scope),
      manualDowntimeAllowed: canUseManualDowntimeWindow(
        user,
        scope,
        changePolicy.requireApprovedChg,
      ),
    },
    tail: {
      health,
      redundancyGroups,
      nodes,
      edges,
      suppressedEdges,
      suppressedCmdbPoolSysIds,
      annotations,
    },
  };
}

export async function buildEnvironmentDiagram(
  envItemId: string,
  user: AuthUser,
  options?: BuildEnvironmentDiagramOptions,
): Promise<EnvironmentDiagramResponse | null> {
  const [built, changePolicy] = await Promise.all([
    buildUserIndependentDiagram(envItemId, options),
    getChangePolicyConfig(),
  ]);
  if (!built) return null;
  const { head, tail } = splitForUser(built, user, built.scope, changePolicy);
  return { ...head, ...tail };
}

/**
 * Same payload as {@link buildEnvironmentDiagram}, shared between readers for up to 15 s
 * (dropped on every health cache invalidation) and already serialized: the large
 * user-independent part is stringified once per cache entry. User-specific flags are
 * computed from the caller's freshly authorized scope.
 */
export async function renderCachedEnvironmentDiagramJson(
  envItemId: string,
  user: AuthUser,
  scope: AppScope,
): Promise<string | null> {
  const [built, changePolicy] = await Promise.all([
    diagramCache.get(envItemId, () => buildUserIndependentDiagram(envItemId)),
    getChangePolicyConfig(),
  ]);
  if (!built) return null;
  const { head, tail } = splitForUser(built, user, scope, changePolicy);
  built.tailJson ??= JSON.stringify(tail);
  return `${JSON.stringify(head).slice(0, -1)},${built.tailJson.slice(1)}`;
}

async function buildUserIndependentDiagram(
  envItemId: string,
  options?: BuildEnvironmentDiagramOptions,
): Promise<BuiltDiagram | null> {
  const ignoreSaved = Boolean(options?.ignoreSavedCustomizations);
  const resetBindings = Boolean(options?.resetCentreonBindings);
  const resolved = await getEnvironmentAppScope(envItemId);
  if (!resolved) return null;

  const { env, app, scope } = resolved;
  const db = getDb();
  const [snowCfg, centreonCfg] = await Promise.all([getServiceNowConfig(), getCentreonConfig()]);
  const schema = resolveEffectiveCmdbSchema(snowCfg);

  const [
    metaRows,
    groupRows,
    savedNodeRows,
    savedEdgeRows,
    annotationRows,
    bindingRows,
    cacheIndex,
    adjacency,
  ] = await Promise.all([
    db
      .select()
      .from(environmentDiagrams)
      .where(eq(environmentDiagrams.environmentItemId, envItemId))
      .limit(1),
    ignoreSaved
      ? Promise.resolve([])
      : db
          .select()
          .from(diagramRedundancyGroups)
          .where(eq(diagramRedundancyGroups.environmentItemId, envItemId)),
    ignoreSaved
      ? Promise.resolve([])
      : db.select().from(diagramNodes).where(eq(diagramNodes.environmentItemId, envItemId)),
    ignoreSaved
      ? Promise.resolve([])
      : db.select().from(diagramEdges).where(eq(diagramEdges.environmentItemId, envItemId)),
    ignoreSaved
      ? Promise.resolve([])
      : db
          .select()
          .from(diagramAnnotations)
          .where(eq(diagramAnnotations.environmentItemId, envItemId)),
    resetBindings
      ? Promise.resolve([])
      : db
          .select()
          .from(componentCentreonBindings)
          .where(eq(componentCentreonBindings.environmentItemId, envItemId)),
    getCentreonCacheIndex(centreonCfg.autoMatch),
    getRelationAdjacency(diagramRelationTypes(schema)),
  ]);
  const meta = metaRows[0];
  const monitoringOverrides =
    options?.monitoringOverrides ??
    DiagramMonitoringOverridesSchema.parse(meta?.monitoringOverrides ?? {});
  const monitoringRules = { ...centreonCfg.diagramMonitoring, ...monitoringOverrides };
  const suppressedCmdbPoolSysIds: string[] = ignoreSaved
    ? []
    : Array.isArray(meta?.suppressedCmdbPoolSysIds)
      ? meta.suppressedCmdbPoolSysIds.filter(
          (s): s is string => typeof s === 'string' && s.length > 0,
        )
      : [];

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

  const cmdbBySysId = new Map<string, typeof cmdbItems.$inferSelect>([[env.sysId, env]]);
  const cmdbById = new Map<string, typeof cmdbItems.$inferSelect>([[env.id, env]]);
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
    serviceChecks: Array.isArray(g.serviceChecks) ? g.serviceChecks : [],
  }));
  const derivedPools = deriveCmdbHaPools(
    envItemId,
    finalTraversal,
    cmdbBySysId,
    savedRedundancyGroups,
    schema,
    monitoringRules.allowLbPoolMembers,
    suppressedCmdbPoolSysIds,
  );

  const savedByKey = new Map(savedNodeRows.map((n) => [n.nodeKey, n]));
  const bindingByKey = new Map(bindingRows.map((b) => [b.nodeKey, b]));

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
          checkTargets: bindingRow.checkTargets as CentreonCheckTarget[],
        }
      : { mode: 'auto', hostId: null, hostName: null, serviceIds: [], serviceNames: [] };

    const attrs = (cmdbItem?.attributes as Record<string, unknown> | undefined) ?? {};
    const deviceType = extractDeviceType(attrs);
    const inferredIcon = inferIconKey({
      sysClassName: cmdbItem?.sysClassName ?? saved?.externalKind ?? null,
      category: cmdbItem?.category ?? null,
      deviceType,
      manufacturer: cmdbItem?.manufacturer ?? null,
      name: cmdbItem?.name ?? saved?.label ?? null,
      os: cmdbItem?.os ?? null,
      isExternal: source === 'external',
      isStack: Boolean(attrs.is_stack),
    });
    const customIcon = (saved?.customIconKey as IconKey | null) ?? null;
    const health = buildComponentHealth(
      {
        name: cmdbItem?.name ?? saved?.label ?? nodeKey,
        fqdn: cmdbItem?.fqdn ?? null,
        ipAddress: cmdbItem?.ipAddress ?? null,
        sysClassName: cmdbItem?.sysClassName,
        attributes: attrs,
      },
      binding,
      cacheIndex,
      centreonCfg,
      true,
      monitoringRules,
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
      ...resolvePoolMembership(
        saved,
        cmdbItem?.sysClassName,
        derivedPools.autoGroupIdsByMemberSysId.get(nodeKey),
      ),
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

  for (const sysId of finalTraversal.componentSysIds) {
    if (derivedPools.poolSysIds.has(sysId)) continue;
    const item = cmdbBySysId.get(sysId);
    if (!item || !isCmdbItemVisibleOnDiagram(item, schema)) continue;
    pushNode(item.sysId, 'cmdb', item, finalTraversal.parentByChildSysId.get(item.sysId) ?? null);
  }
  for (const saved of savedNodeRows) {
    if (usedKeys.has(saved.nodeKey)) continue;
    pushNode(
      saved.nodeKey,
      saved.source as DiagramNode['source'],
      saved.cmdbItemId ? (cmdbById.get(saved.cmdbItemId) ?? null) : null,
      saved.parentNodeKey ?? null,
    );
  }
  if (env.kind === 'business_app' && nodes.length === 0) {
    const isManuallyBound = bindingByKey.has(env.sysId);
    const isAutoMatched = autoMatchHostIndexed(env, cacheIndex, centreonCfg.autoMatch) !== null;
    if (isManuallyBound || isAutoMatched) pushNode(env.sysId, 'cmdb', env, null);
  }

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
  const nodesByKey = new Map(nodes.map((node) => [node.nodeKey, node]));

  for (const te of finalTraversal.componentEdges) {
    const srcPool = derivedPools.groupByPoolSysId.get(te.sourceSysId);
    const tgtPool = derivedPools.groupByPoolSysId.get(te.targetSysId);
    const sourceKey = srcPool ? `pool-${srcPool.id}` : te.sourceSysId;
    const targetKey = tgtPool ? `pool-${tgtPool.id}` : te.targetSysId;
    if (srcPool && !nodesByKey.get(te.targetSysId)?.redundancyGroupIds.includes(srcPool.id)) {
      continue;
    }
    const sourceNode = nodesByKey.get(te.sourceSysId);
    if (
      tgtPool &&
      sourceNode?.sysClassName !== LB_SERVICE_CLASS &&
      sourceNode?.redundancyGroupIds.includes(tgtPool.id)
    ) {
      continue;
    }
    if (!validEndpointKeys.has(sourceKey) || !validEndpointKeys.has(targetKey)) continue;
    if (
      hiddenCmdbExact.has(`${sourceKey}->${targetKey}:${te.relationType}`) ||
      hiddenCmdbAny.has(`${sourceKey}->${targetKey}`)
    ) {
      continue;
    }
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
      redundancyGroupIds: n.redundancyGroupIds,
      isDataInterface: n.kind === 'data_interface',
      sharedHostId:
        n.health.matchedBy === 'auto_shared_host' ? (n.health.hostId ?? undefined) : undefined,
      services: n.health.services,
    })),
    redundancyGroups,
    { downtimeSuppressesCritical: centreonCfg.downtimeSuppressesCritical },
  );

  return {
    scope,
    response: {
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
      hasLayoutSaved: ignoreSaved ? false : Boolean(meta?.hasLayoutSaved),
      monitoring: { defaults: centreonCfg.diagramMonitoring, overrides: monitoringOverrides },
      health: rollup,
      redundancyGroups,
      nodes,
      edges,
      suppressedEdges,
      suppressedCmdbPoolSysIds,
      annotations,
    },
  };
}
