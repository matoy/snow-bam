import { and, eq, inArray } from 'drizzle-orm';
import {
  DiagramMonitoringOverridesSchema,
  LB_SERVICE_CLASS,
  classifyCmdbItem,
  extractDeviceType,
  resolveEffectiveCmdbSchema,
  type RedundancyGroup,
} from '@snow-bam/shared';
import { getSnowConnector } from '../../connectors/factory.js';
import type { RawCmdbItem } from '../../connectors/servicenow/types.js';
import { getDb } from '../../db/client.js';
import {
  cmdbItems,
  cmdbRelations,
  diagramEdges,
  diagramNodes,
  diagramRedundancyGroups,
  environmentDiagrams,
} from '../../db/schema.js';
import { getCentreonConfig, getServiceNowConfig } from '../settings.service.js';
import { getRelationAdjacency } from './reference-cache.js';
import {
  deriveCmdbHaPools,
  deterministicUuid,
  diagramRelationTypes,
  traverseEnvironmentCmdbGraph,
} from './scope.js';

async function upsertRawCmdbItem(found: RawCmdbItem): Promise<typeof cmdbItems.$inferSelect> {
  const db = getDb();
  const [item] = await db
    .insert(cmdbItems)
    .values({
      sysId: found.sysId,
      sysClassName: found.sysClassName,
      kind: found.kind,
      name: found.name,
      fqdn: found.fqdn,
      ipAddress: found.ipAddress,
      category: found.category,
      manufacturer: found.manufacturer,
      os: found.os,
      itDomain: found.itDomain,
      businessCriticality: found.businessCriticality,
      operationalStatus: found.operationalStatus,
      ownedBy: found.ownedBy,
      ownedByEmail: found.ownedByEmail,
      supportGroup: found.supportGroup,
      description: found.description,
      environmentName: found.environmentName,
      snowDeepLink: found.snowDeepLink,
      attributes: found.attributes,
      lastSyncedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: cmdbItems.sysId,
      set: { lastSyncedAt: new Date() },
    })
    .returning();
  if (!item) throw new Error(`Failed to store CMDB CI ${found.sysId}`);
  return item;
}

export interface AddedThirdPartyResult {
  added: true;
  sysId: string;
  label: string;
  sysClassName: string;
  kind: string;
  importedChildrenCount: number;
}

export async function addThirdPartyCmdbCiToDiagram(
  envId: string,
  sysId: string,
): Promise<AddedThirdPartyResult | null> {
  const snow = await getSnowConnector();
  const found = await snow.getCIBySysId(sysId);
  if (!found) return null;

  const db = getDb();
  const item = await upsertRawCmdbItem(found);
  const [snowCfg, centreonCfg] = await Promise.all([getServiceNowConfig(), getCentreonConfig()]);
  const schema = resolveEffectiveCmdbSchema(snowCfg);
  const classified = classifyCmdbItem(
    item.sysClassName,
    item.category,
    schema,
    extractDeviceType(item.attributes as Record<string, unknown> | null),
  );

  if (classified.kind !== 'ha_pool') {
    await db
      .insert(diagramNodes)
      .values({
        environmentItemId: envId,
        nodeKey: item.sysId,
        source: 'cmdb_third_party',
        cmdbItemId: item.id,
        label: item.name,
        subtitle: item.category ?? item.sysClassName,
        impact: 'critical',
        positionX: 80,
        positionY: 80,
        isSharedOrNetwork: true,
      })
      .onConflictDoNothing();
    return {
      added: true,
      sysId: item.sysId,
      label: item.name,
      sysClassName: item.sysClassName,
      kind: classified.kind,
      importedChildrenCount: 0,
    };
  }

  // 1. Unsuppress if previously deleted on this environment
  const [meta] = await db
    .select()
    .from(environmentDiagrams)
    .where(eq(environmentDiagrams.environmentItemId, envId))
    .limit(1);
  const suppressedPools = Array.isArray(meta?.suppressedCmdbPoolSysIds)
    ? meta.suppressedCmdbPoolSysIds.filter(
        (s): s is string => typeof s === 'string' && s.length > 0,
      )
    : [];
  const nextSuppressedPools = suppressedPools.filter((s) => s !== item.sysId);
  if (nextSuppressedPools.length !== suppressedPools.length) {
    await db
      .update(environmentDiagrams)
      .set({ suppressedCmdbPoolSysIds: nextSuppressedPools, updatedAt: new Date() })
      .where(eq(environmentDiagrams.environmentItemId, envId));
  }

  // 2. Remove any stale plain third-party node for this pool sysId
  await db
    .delete(diagramNodes)
    .where(
      and(
        eq(diagramNodes.environmentItemId, envId),
        eq(diagramNodes.nodeKey, item.sysId),
        eq(diagramNodes.source, 'cmdb_third_party'),
      ),
    );

  // 3. Reuse or insert the HA pool redundancy group
  const existingGroups = await db
    .select()
    .from(diagramRedundancyGroups)
    .where(eq(diagramRedundancyGroups.environmentItemId, envId));
  let poolGroup = existingGroups.find((g) => g.cmdbPoolSysId === item.sysId);
  if (!poolGroup) {
    const newId = deterministicUuid(`cmdb-ha-pool:${envId}:${item.sysId}`);
    await db
      .insert(diagramRedundancyGroups)
      .values({
        id: newId,
        environmentItemId: envId,
        name: item.name,
        minHealthy: 1,
        color: '#0ea5e9',
        cmdbPoolSysId: item.sysId,
      })
      .onConflictDoNothing();
    const [reloaded] = await db
      .select()
      .from(diagramRedundancyGroups)
      .where(
        and(
          eq(diagramRedundancyGroups.environmentItemId, envId),
          eq(diagramRedundancyGroups.cmdbPoolSysId, item.sysId),
        ),
      )
      .limit(1);
    poolGroup = reloaded;
  }
  if (!poolGroup) throw new Error(`Failed to create HA pool group for ${item.sysId}`);

  // 4. Import 1-level direct CMDB child members from ServiceNow
  const direct = snow.fetchDirectChildren
    ? await snow.fetchDirectChildren(item.sysId, 50)
    : { children: [], relations: [] };

  const monitoringOverrides = DiagramMonitoringOverridesSchema.parse(
    meta?.monitoringOverrides ?? {},
  );
  const allowLbPoolMembers = {
    ...centreonCfg.diagramMonitoring,
    ...monitoringOverrides,
  }.allowLbPoolMembers;

  const eligibleChildren = direct.children.filter((child) => {
    if (child.operationalStatus?.trim().toLowerCase() === 'retired') return false;
    if (child.kind === 'data_interface') return false;
    const childClassified = classifyCmdbItem(
      child.sysClassName,
      child.category,
      schema,
      extractDeviceType(child.attributes),
    );
    if (!childClassified.showOnDiagram || childClassified.kind === 'ha_pool') return false;
    if (
      child.sysClassName === LB_SERVICE_CLASS
        ? !allowLbPoolMembers
        : childClassified.kind === 'load_balancer'
    ) {
      return false;
    }
    return true;
  });

  if (eligibleChildren.length === 0) {
    return {
      added: true,
      sysId: item.sysId,
      label: item.name,
      sysClassName: item.sysClassName,
      kind: classified.kind,
      importedChildrenCount: 0,
    };
  }

  const childRows = new Map<string, typeof cmdbItems.$inferSelect>();
  for (const child of eligibleChildren) {
    const row = await upsertRawCmdbItem(child);
    childRows.set(child.sysId, row);
  }
  if (direct.relations.length > 0) {
    const eligibleSysIds = new Set(eligibleChildren.map((c) => c.sysId));
    const now = new Date();
    const relsToInsert = direct.relations.filter(
      (r) =>
        (r.parentSysId === item.sysId && eligibleSysIds.has(r.childSysId)) ||
        (r.childSysId === item.sysId && eligibleSysIds.has(r.parentSysId)),
    );
    if (relsToInsert.length > 0) {
      await db
        .insert(cmdbRelations)
        .values(
          relsToInsert.map((rel) => ({
            parentSysId: rel.parentSysId,
            childSysId: rel.childSysId,
            relationType: rel.relationType,
            source: 'cmdb',
            lastSyncedAt: now,
          })),
        )
        .onConflictDoNothing();
    }
  }

  // 5. Inspect existing diagram nodes, edges & environment traversal to avoid duplicates / stealing pool members
  const [[envItem], savedNodes, existingEdges, adjacency] = await Promise.all([
    db.select().from(cmdbItems).where(eq(cmdbItems.id, envId)).limit(1),
    db.select().from(diagramNodes).where(eq(diagramNodes.environmentItemId, envId)),
    db.select().from(diagramEdges).where(eq(diagramEdges.environmentItemId, envId)),
    getRelationAdjacency(diagramRelationTypes(schema)),
  ]);
  const savedNodeByKey = new Map(savedNodes.map((n) => [n.nodeKey, n]));
  const existingPoolEdgeKeys = new Set(
    existingEdges
      .filter((e) => e.source !== 'cmdb_hidden' && e.sourceNodeKey === `pool-${poolGroup.id}`)
      .map((e) => e.targetNodeKey),
  );
  const ensureMembershipEdge = async (targetNodeKey: string) => {
    if (existingPoolEdgeKeys.has(targetNodeKey)) return;
    existingPoolEdgeKeys.add(targetNodeKey);
    await db.insert(diagramEdges).values({
      environmentItemId: envId,
      sourceNodeKey: `pool-${poolGroup.id}`,
      targetNodeKey,
      label: poolGroup.name,
      relationType: 'Depends on::Used by',
      source: 'manual',
      style: 'dashed',
    });
  };

  let traversedSysIds = new Set<string>();
  let autoGroupIdsByMember = new Map<string, string[]>();
  if (envItem) {
    const prelim = traverseEnvironmentCmdbGraph(envItem.sysId, adjacency, new Map(), schema);
    const linkedItems =
      prelim.componentSysIds.size > 0
        ? await db
            .select()
            .from(cmdbItems)
            .where(inArray(cmdbItems.sysId, Array.from(prelim.componentSysIds)))
        : [];
    const cmdbBySysId = new Map<string, typeof cmdbItems.$inferSelect>([[envItem.sysId, envItem]]);
    for (const li of linkedItems) cmdbBySysId.set(li.sysId, li);
    const finalTraversal = traverseEnvironmentCmdbGraph(
      envItem.sysId,
      adjacency,
      cmdbBySysId,
      schema,
    );
    traversedSysIds = finalTraversal.componentSysIds;
    const savedGroupDtos: RedundancyGroup[] = existingGroups.map((g) => ({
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
    autoGroupIdsByMember = deriveCmdbHaPools(
      envId,
      finalTraversal,
      cmdbBySysId,
      savedGroupDtos,
      schema,
      allowLbPoolMembers,
      nextSuppressedPools,
    ).autoGroupIdsByMemberSysId;
  }

  let addedIdx = 0;
  for (const child of eligibleChildren) {
    const childRow = childRows.get(child.sysId);
    if (!childRow) continue;
    const saved = savedNodeByKey.get(child.sysId);
    if (saved) {
      const existingIds =
        Array.isArray(saved.redundancyGroupIds) && saved.redundancyGroupIds.length > 0
          ? Array.from(new Set(saved.redundancyGroupIds.filter(Boolean)))
          : saved.redundancyGroupId
            ? [saved.redundancyGroupId]
            : [];
      const nextIds = existingIds.includes(poolGroup.id)
        ? existingIds
        : [...existingIds, poolGroup.id];
      if (nextIds.length !== existingIds.length) {
        await db
          .update(diagramNodes)
          .set({
            redundancyGroupId: nextIds[0] ?? null,
            redundancyGroupIds: nextIds,
            poolMembershipOverride: true,
            updatedAt: new Date(),
          })
          .where(eq(diagramNodes.id, saved.id));
      }
      await ensureMembershipEdge(childRow.sysId);
      continue;
    }

    const posX = 120 + (addedIdx % 3) * 260;
    const posY = 120 + Math.floor(addedIdx / 3) * 150;
    if (traversedSysIds.has(child.sysId)) {
      const existingAutoIds = autoGroupIdsByMember.get(child.sysId) ?? [];
      const nextIds = existingAutoIds.includes(poolGroup.id)
        ? existingAutoIds
        : [...existingAutoIds, poolGroup.id];
      await db
        .insert(diagramNodes)
        .values({
          environmentItemId: envId,
          nodeKey: childRow.sysId,
          source: 'cmdb',
          cmdbItemId: childRow.id,
          label: childRow.name,
          subtitle: childRow.category ?? childRow.sysClassName,
          impact: 'critical',
          redundancyGroupId: nextIds[0] ?? null,
          redundancyGroupIds: nextIds,
          poolMembershipOverride: true,
          positionX: posX,
          positionY: posY,
          isSharedOrNetwork: false,
        })
        .onConflictDoNothing();
      await ensureMembershipEdge(childRow.sysId);
      addedIdx += 1;
      continue;
    }

    await db
      .insert(diagramNodes)
      .values({
        environmentItemId: envId,
        nodeKey: childRow.sysId,
        source: 'cmdb_third_party',
        cmdbItemId: childRow.id,
        label: childRow.name,
        subtitle: childRow.category ?? childRow.sysClassName,
        impact: 'critical',
        redundancyGroupId: poolGroup.id,
        redundancyGroupIds: [poolGroup.id],
        poolMembershipOverride: true,
        positionX: posX,
        positionY: posY,
        isSharedOrNetwork: true,
      })
      .onConflictDoNothing();
    await ensureMembershipEdge(childRow.sysId);
    addedIdx += 1;
  }

  return {
    added: true,
    sysId: item.sysId,
    label: item.name,
    sysClassName: item.sysClassName,
    kind: classified.kind,
    importedChildrenCount: addedIdx,
  };
}
