import { eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '../../db/client.js';
import {
  centreonStatusCache,
  cmdbItems,
  cmdbRelations,
  diagramEdges,
  diagramNodes,
  diagramRedundancyGroups,
  domainApplications,
  domains,
  environmentDiagrams,
  teamApplications,
  teams,
} from '../../db/schema.js';
import type { RawCmdbItem, RawCmdbRelation } from '../../connectors/servicenow/types.js';
import type { CentreonHostSnapshot } from '../../connectors/centreon/types.js';
import { invalidateHealthSummaryCache } from '../diagram.service.js';

export async function upsertCmdbItem(item: RawCmdbItem): Promise<string> {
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

export async function upsertCmdbItemsBatch(items: RawCmdbItem[]): Promise<void> {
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

export async function upsertCmdbRelations(rels: RawCmdbRelation[]): Promise<void> {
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
    await db.delete(cmdbItems).where(inArray(cmdbItems.id, retiredIds.slice(i, i + 200)));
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

export async function touchEnvironmentDiagramsBySysIds(envSysIds: string[]): Promise<void> {
  if (envSysIds.length === 0) return;
  const db = getDb();
  const unique = Array.from(new Set(envSysIds.filter(Boolean)));
  const now = new Date();
  for (let i = 0; i < unique.length; i += 100) {
    const envRows = await db
      .select({ id: cmdbItems.id })
      .from(cmdbItems)
      .where(inArray(cmdbItems.sysId, unique.slice(i, i + 100)));
    if (envRows.length === 0) continue;
    await db
      .insert(environmentDiagrams)
      .values(envRows.map((e) => ({ environmentItemId: e.id, lastCmdbSyncAt: now })))
      .onConflictDoUpdate({
        target: environmentDiagrams.environmentItemId,
        set: { lastCmdbSyncAt: now },
      });
  }
  invalidateHealthSummaryCache();
}

export async function seedMockDemoTopology(): Promise<void> {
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
    .values({ domainId: opsDomain.id, name: 'ERP Ops', description: 'Owns Supply Chain ERP' })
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
  const assignments: Array<[string, string, string | undefined]> = [
    ['ba-ecommerce-001', digitalDomain.id, storefrontTeam?.id],
    ['ba-payments-004', digitalDomain.id, paymentsTeam?.id],
    ['ba-erp-002', opsDomain.id, erpTeam?.id],
    ['ba-finance-003', opsDomain.id, financeTeam?.id],
  ];
  for (const [sysId, domainId, teamId] of assignments) {
    const appItemId = appIdBySys.get(sysId);
    if (!appItemId || !teamId) continue;
    await db.insert(domainApplications).values({ domainId, appItemId }).onConflictDoNothing();
    await db.insert(teamApplications).values({ teamId, appItemId }).onConflictDoNothing();
  }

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
