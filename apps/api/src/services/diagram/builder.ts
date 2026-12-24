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
  centreonStatusCache,
  cmdbItems,
  cmdbRelations,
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
import { autoMatchHostIndexed, buildCentreonCacheIndex, buildComponentHealth } from './matching.js';
import {
  buildRelationAdjacency,
  deriveCmdbHaPools,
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

export async function buildEnvironmentDiagram(
  envItemId: string,
  user: AuthUser,
  options?: BuildEnvironmentDiagramOptions,
): Promise<EnvironmentDiagramResponse | null> {
  const ignoreSaved = Boolean(options?.ignoreSavedCustomizations);
  const resetBindings = Boolean(options?.resetCentreonBindings);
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
    db.select().from(centreonStatusCache),
  ]);
  const meta = metaRows[0];
  const monitoringOverrides =
    options?.monitoringOverrides ??
    DiagramMonitoringOverridesSchema.parse(meta?.monitoringOverrides ?? {});
  const monitoringRules = { ...centreonCfg.diagramMonitoring, ...monitoringOverrides };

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
  }));
  const derivedPools = deriveCmdbHaPools(
    envItemId,
    finalTraversal,
    cmdbBySysId,
    savedRedundancyGroups,
    schema,
    monitoringRules.allowLbPoolMembers,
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
        derivedPools.autoGroupIdByMemberSysId.get(nodeKey),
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
    if (srcPool && nodesByKey.get(te.targetSysId)?.redundancyGroupId === srcPool.id) {
      continue;
    }
    const sourceNode = nodesByKey.get(te.sourceSysId);
    if (
      tgtPool &&
      sourceNode?.sysClassName !== LB_SERVICE_CLASS &&
      sourceNode?.redundancyGroupId === tgtPool.id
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
      isDataInterface: n.kind === 'data_interface',
      sharedHostId:
        n.health.matchedBy === 'auto_shared_host' ? (n.health.hostId ?? undefined) : undefined,
    })),
    redundancyGroups,
    { downtimeSuppressesCritical: centreonCfg.downtimeSuppressesCritical },
  );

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
    canEdit: canEditApp(user, scope),
    requiresSafeguardForDowntime:
      changePolicy.alwaysRequireSafeguard || requiresOwnerCoordinationSafeguard(user, scope),
    manualDowntimeAllowed: canUseManualDowntimeWindow(user, scope, changePolicy.requireApprovedChg),
    hasLayoutSaved: ignoreSaved ? false : Boolean(meta?.hasLayoutSaved),
    monitoring: { defaults: centreonCfg.diagramMonitoring, overrides: monitoringOverrides },
    health: rollup,
    redundancyGroups,
    nodes,
    edges,
    suppressedEdges,
    annotations,
  };
}
