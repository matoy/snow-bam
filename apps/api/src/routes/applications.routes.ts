import type { FastifyInstance } from 'fastify';
import { and, eq, inArray } from 'drizzle-orm';
import {
  CatalogFiltersSchema,
  canEditApp,
  canReadApp,
  extractDeviceType,
  extractSnowFieldDisplay,
  inferIconKey,
  resolveEffectiveCmdbSchema,
  rollupApplicationHealth,
  type AppScope,
  type ApplicationDetail,
  type ApplicationSummary,
  type DataInterfaceFlow,
  type EnvironmentCard,
} from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  cmdbItems,
  cmdbRelations,
  domainApplications,
  domains,
  teamApplications,
  teams,
} from '../db/schema.js';
import { requireAuth } from '../security/auth.js';
import { getServiceNowConfig } from '../services/settings.service.js';
import {
  computeEnvironmentsHealthBatch,
  type EnvironmentHealthSummary,
} from '../services/diagram.service.js';
import { syncApplicationGraph, syncCentreonCache } from '../services/sync.service.js';
import { getSnowConnector } from '../connectors/factory.js';
import { resolveEnvUsedFor } from './domains.routes.js';

const IGNORED_CRITICALITY_VALUES = new Set(['false', 'none', '-- none --', 'null']);

export function normalizeCriticalityValue(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || IGNORED_CRITICALITY_VALUES.has(trimmed.toLowerCase())) {
    return null;
  }
  return trimmed;
}

export async function applicationsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/applications', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;

    const filtersParsed = CatalogFiltersSchema.safeParse(req.query);
    const filters = filtersParsed.success
      ? filtersParsed.data
      : {
          itDomain: [],
          businessCriticality: [],
          operationalStatus: [],
          ownedBy: [],
          itApplicationOwner: [],
          managedByGroup: [],
          supportGroup: [],
          usedFor: [],
          healthStatus: [],
          domainId: [],
          teamId: [],
        };

    const db = getDb();
    const snowCfg = await getServiceNowConfig();
    const schema = resolveEffectiveCmdbSchema(snowCfg);
    const appToEnvTypes = Array.from(
      new Set(
        schema.relations
          .filter((r) => r.enabled && r.role === 'app_to_environment')
          .map((r) => r.relationType)
          .filter(Boolean),
      ),
    );

    const [appRows, domAppRows, teamAppRows, domainRows, teamRows, envRels] = await Promise.all([
      db.select().from(cmdbItems).where(eq(cmdbItems.kind, 'business_app')),
      db.select().from(domainApplications),
      db.select().from(teamApplications),
      db.select().from(domains),
      db.select().from(teams),
      appToEnvTypes.length > 0
        ? db.select().from(cmdbRelations).where(inArray(cmdbRelations.relationType, appToEnvTypes))
        : Promise.resolve([]),
    ]);

    const domainById = new Map(domainRows.map((d) => [d.id, d]));
    const teamById = new Map(teamRows.map((t) => [t.id, t]));

    const domIdsByApp = new Map<string, string[]>();
    for (const r of domAppRows) {
      const list = domIdsByApp.get(r.appItemId);
      if (list) list.push(r.domainId);
      else domIdsByApp.set(r.appItemId, [r.domainId]);
    }
    const teamIdsByApp = new Map<string, string[]>();
    for (const r of teamAppRows) {
      const list = teamIdsByApp.get(r.appItemId);
      if (list) list.push(r.teamId);
      else teamIdsByApp.set(r.appItemId, [r.teamId]);
    }
    const envSysIdsByApp = new Map<string, string[]>();
    for (const r of envRels) {
      const list = envSysIdsByApp.get(r.parentSysId);
      if (list) list.push(r.childSysId);
      else envSysIdsByApp.set(r.parentSysId, [r.childSysId]);
    }

    const envSysIds = Array.from(new Set(envRels.map((r) => r.childSysId)));
    const envItemRows =
      envSysIds.length > 0
        ? await db.select().from(cmdbItems).where(inArray(cmdbItems.sysId, envSysIds))
        : [];
    const envBySysId = new Map(envItemRows.map((e) => [e.sysId, e]));

    const results: ApplicationSummary[] = [];
    const facetDomains = new Set<string>();
    const facetCriticalities = new Set<string>();
    const facetStatuses = new Set<string>();
    const facetSupportGroups = new Set<string>();
    const facetManagedByGroups = new Set<string>();
    const facetOwners = new Set<string>();
    const facetItApplicationOwners = new Set<string>();
    const usedForCountsByLower = new Map<string, { value: string; count: number }>();
    const seenFacetEnvIds = new Set<string>();

    const filteredApps: Array<{
      row: (typeof appRows)[number];
      assignedDomainIds: string[];
      assignedTeamIds: string[];
      scope: AppScope;
      normalizedCriticality: string | null;
      managedByGroup: string | null;
      itApplicationOwner: string | null;
      envItems: Array<typeof cmdbItems.$inferSelect>;
      isFallbackAppEnv: boolean;
    }> = [];
    const envsToEvaluate = new Map<string, typeof cmdbItems.$inferSelect>();

    for (const row of appRows) {
      if (row.operationalStatus?.trim().toLowerCase() === 'retired') continue;
      const assignedDomainIds = domIdsByApp.get(row.id) ?? [];
      const assignedTeamIds = teamIdsByApp.get(row.id) ?? [];
      const teamDomainIds = assignedTeamIds
        .map((tid) => teamById.get(tid)?.domainId)
        .filter((x): x is string => Boolean(x));

      const scope: AppScope = {
        domainIds: assignedDomainIds,
        teamIds: assignedTeamIds,
        teamDomainIds,
      };

      if (!canReadApp(user, scope)) continue;

      const attrs = row.attributes as Record<string, unknown> | null;
      const normalizedCriticality = normalizeCriticalityValue(row.businessCriticality);
      const managedByGroup =
        row.managedByGroup?.trim() || extractSnowFieldDisplay(attrs?.managed_by_group) || null;
      const itApplicationOwner =
        row.itApplicationOwner?.trim() ||
        extractSnowFieldDisplay(attrs?.it_application_owner) ||
        null;

      // Collect filter facets strictly from valid values present on apps visible to this user
      if (row.itDomain?.trim()) facetDomains.add(row.itDomain.trim());
      if (normalizedCriticality) facetCriticalities.add(normalizedCriticality);
      if (row.operationalStatus?.trim()) facetStatuses.add(row.operationalStatus.trim());
      if (row.supportGroup?.trim()) facetSupportGroups.add(row.supportGroup.trim());
      if (managedByGroup) facetManagedByGroups.add(managedByGroup);
      if (row.ownedBy?.trim()) facetOwners.add(row.ownedBy.trim());
      if (itApplicationOwner) facetItApplicationOwners.add(itApplicationOwner);

      const childEnvSysIds = envSysIdsByApp.get(row.sysId) ?? [];
      const envItems = childEnvSysIds
        .map((sid) => envBySysId.get(sid))
        .filter(
          (e): e is typeof cmdbItems.$inferSelect =>
            Boolean(e) && e!.operationalStatus?.trim().toLowerCase() !== 'retired',
        );

      for (const envRow of envItems) {
        const uf = resolveEnvUsedFor(envRow);
        if (uf && !seenFacetEnvIds.has(envRow.id)) {
          seenFacetEnvIds.add(envRow.id);
          const key = uf.toLowerCase();
          const existing = usedForCountsByLower.get(key);
          if (existing) existing.count += 1;
          else usedForCountsByLower.set(key, { value: uf, count: 1 });
        }
      }

      // Apply multi-select ServiceNow & scope filters (OR within a filter, AND across filters)
      if (
        filters.itDomain.length > 0 &&
        (!row.itDomain || !filters.itDomain.includes(row.itDomain.trim()))
      ) {
        continue;
      }
      if (
        filters.businessCriticality.length > 0 &&
        (!normalizedCriticality || !filters.businessCriticality.includes(normalizedCriticality))
      ) {
        continue;
      }
      if (
        filters.operationalStatus.length > 0 &&
        (!row.operationalStatus ||
          !filters.operationalStatus.includes(row.operationalStatus.trim()))
      ) {
        continue;
      }
      if (
        filters.ownedBy.length > 0 &&
        (!row.ownedBy || !filters.ownedBy.includes(row.ownedBy.trim()))
      ) {
        continue;
      }
      if (
        filters.itApplicationOwner.length > 0 &&
        (!itApplicationOwner ||
          !filters.itApplicationOwner.some(
            (v) => v.toLowerCase() === itApplicationOwner.toLowerCase(),
          ))
      ) {
        continue;
      }
      if (
        filters.managedByGroup.length > 0 &&
        (!managedByGroup ||
          !filters.managedByGroup.some((v) => v.toLowerCase() === managedByGroup.toLowerCase()))
      ) {
        continue;
      }
      if (
        filters.supportGroup.length > 0 &&
        (!row.supportGroup || !filters.supportGroup.includes(row.supportGroup.trim()))
      ) {
        continue;
      }
      if (
        filters.domainId.length > 0 &&
        !filters.domainId.some(
          (did) => assignedDomainIds.includes(did) || teamDomainIds.includes(did),
        )
      ) {
        continue;
      }
      if (
        filters.teamId.length > 0 &&
        !filters.teamId.some((tid) => assignedTeamIds.includes(tid))
      ) {
        continue;
      }
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const hay =
          `${row.name} ${row.description ?? ''} ${itApplicationOwner ?? ''} ${row.ownedBy ?? ''} ${managedByGroup ?? ''} ${row.supportGroup ?? ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const isFallbackAppEnv = envItems.length === 0;
      let evalItems = isFallbackAppEnv ? [row] : envItems;
      if (filters.usedFor.length > 0) {
        const targetLower = new Set(filters.usedFor.map((v) => v.toLowerCase()));
        evalItems = isFallbackAppEnv
          ? []
          : envItems.filter((e) => {
              const uf = resolveEnvUsedFor(e);
              return Boolean(uf && targetLower.has(uf.toLowerCase()));
            });
        if (evalItems.length === 0) continue;
      }
      for (const item of evalItems) envsToEvaluate.set(item.id, item);

      filteredApps.push({
        row,
        assignedDomainIds,
        assignedTeamIds,
        scope,
        normalizedCriticality,
        managedByGroup,
        itApplicationOwner,
        envItems: evalItems,
        isFallbackAppEnv,
      });
    }

    const healthByEnvId = await computeEnvironmentsHealthBatch(Array.from(envsToEvaluate.values()));
    const emptyHealth: EnvironmentHealthSummary = {
      status: 'UNMONITORED',
      inDowntime: false,
      acknowledged: false,
      degraded: false,
      componentCount: 0,
      monitoredComponentCount: 0,
    };

    for (const entry of filteredApps) {
      const {
        row,
        assignedDomainIds,
        assignedTeamIds,
        scope,
        normalizedCriticality,
        managedByGroup,
        itApplicationOwner,
        envItems,
      } = entry;
      const environments: EnvironmentCard[] = envItems.map((envRow) => {
        const h = healthByEnvId.get(envRow.id) ?? emptyHealth;
        const usedFor = entry.isFallbackAppEnv ? null : resolveEnvUsedFor(envRow);
        return {
          id: envRow.id,
          sysId: envRow.sysId,
          name: envRow.name,
          environmentType: entry.isFallbackAppEnv
            ? 'Business App'
            : (usedFor ?? envRow.environmentName),
          usedFor,
          operationalStatus: envRow.operationalStatus,
          ownedBy: envRow.ownedBy,
          supportGroup: envRow.supportGroup,
          healthStatus: h.status,
          inDowntime: h.inDowntime,
          acknowledged: h.acknowledged,
          degraded: h.degraded,
          componentCount: h.componentCount,
          lastSyncedAt: envRow.lastSyncedAt.toISOString(),
          snowDeepLink: envRow.snowDeepLink,
        };
      });

      const healthStatus = rollupApplicationHealth(environments.map((e) => e.healthStatus));
      if (filters.healthStatus.length > 0 && !filters.healthStatus.includes(healthStatus)) continue;

      results.push({
        id: row.id,
        sysId: row.sysId,
        name: row.name,
        description: row.description,
        itDomain: row.itDomain,
        businessCriticality: normalizedCriticality,
        operationalStatus: row.operationalStatus,
        ownedBy: row.ownedBy,
        ownedByEmail: row.ownedByEmail,
        itApplicationOwner,
        managedByGroup,
        supportGroup: row.supportGroup,
        snowDeepLink: row.snowDeepLink,
        healthStatus,
        inDowntime: environments.some((e) => e.inDowntime),
        acknowledged: environments.some((e) => e.acknowledged),
        degraded: environments.some((e) => e.degraded),
        environments,
        assignedDomains: assignedDomainIds
          .map((id) => domainById.get(id))
          .filter((d): d is (typeof domainRows)[number] => Boolean(d))
          .map((d) => ({ id: d.id, name: d.name })),
        assignedTeams: assignedTeamIds
          .map((id) => teamById.get(id))
          .filter((t): t is (typeof teamRows)[number] => Boolean(t))
          .map((t) => ({ id: t.id, name: t.name, domainId: t.domainId })),
        canEdit: canEditApp(user, scope),
        lastSyncedAt: row.lastSyncedAt.toISOString(),
      });
    }

    const usedForOptions = Array.from(usedForCountsByLower.values()).sort((a, b) =>
      a.value.localeCompare(b.value),
    );

    return {
      applications: results.sort((a, b) => a.name.localeCompare(b.name)),
      facets: {
        itDomains: Array.from(facetDomains).sort(),
        businessCriticalities: Array.from(facetCriticalities).sort(),
        operationalStatuses: Array.from(facetStatuses).sort(),
        supportGroups: Array.from(facetSupportGroups).sort(),
        managedByGroups: Array.from(facetManagedByGroups).sort(),
        owners: Array.from(facetOwners).sort(),
        itApplicationOwners: Array.from(facetItApplicationOwners).sort(),
        usedForOptions,
        itDomainFieldLabel: snowCfg.fields.itDomain,
        businessCriticalityFieldLabel: snowCfg.fields.businessCriticality,
      },
    };
  });

  app.get('/api/v1/applications/:id', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };

    const db = getDb();
    const snowCfg = await getServiceNowConfig();
    const [row] = await db.select().from(cmdbItems).where(eq(cmdbItems.id, id)).limit(1);
    if (!row || row.kind !== 'business_app') {
      return reply.code(404).send({ error: 'Application not found' });
    }

    const [domAppRows, teamAppRows, domainRows, teamRows] = await Promise.all([
      db.select().from(domainApplications).where(eq(domainApplications.appItemId, row.id)),
      db.select().from(teamApplications).where(eq(teamApplications.appItemId, row.id)),
      db.select().from(domains),
      db.select().from(teams),
    ]);
    const teamById = new Map(teamRows.map((t) => [t.id, t]));
    const domainById = new Map(domainRows.map((d) => [d.id, d]));

    const assignedDomainIds = domAppRows.map((r) => r.domainId);
    const assignedTeamIds = teamAppRows.map((r) => r.teamId);
    const teamDomainIds = assignedTeamIds
      .map((tid) => teamById.get(tid)?.domainId)
      .filter((x): x is string => Boolean(x));

    const scope: AppScope = {
      domainIds: assignedDomainIds,
      teamIds: assignedTeamIds,
      teamDomainIds,
    };

    if (!canReadApp(user, scope)) {
      return reply.code(403).send({ error: 'Access denied to this business application' });
    }

    const schema = resolveEffectiveCmdbSchema(snowCfg);
    const appToEnvTypes = Array.from(
      new Set(
        schema.relations
          .filter((r) => r.enabled && r.role === 'app_to_environment')
          .map((r) => r.relationType)
          .filter(Boolean),
      ),
    );
    const envRels =
      appToEnvTypes.length > 0
        ? await db
            .select()
            .from(cmdbRelations)
            .where(
              and(
                eq(cmdbRelations.parentSysId, row.sysId),
                inArray(cmdbRelations.relationType, appToEnvTypes),
              ),
            )
        : [];
    const envSysIds = envRels.map((r) => r.childSysId);
    const envRows =
      envSysIds.length > 0
        ? await db.select().from(cmdbItems).where(inArray(cmdbItems.sysId, envSysIds))
        : [];

    const isFallback = envRows.length === 0;
    const evalRows = isFallback ? [row] : envRows;
    const healthByEnvId = await computeEnvironmentsHealthBatch(evalRows);
    const emptyHealth: EnvironmentHealthSummary = {
      status: 'UNMONITORED',
      inDowntime: false,
      acknowledged: false,
      degraded: false,
      componentCount: 0,
      monitoredComponentCount: 0,
    };

    const environments: EnvironmentCard[] = evalRows.map((envRow) => {
      const h = healthByEnvId.get(envRow.id) ?? emptyHealth;
      const usedFor = isFallback ? null : resolveEnvUsedFor(envRow);
      return {
        id: envRow.id,
        sysId: envRow.sysId,
        name: envRow.name,
        environmentType: isFallback ? 'Business App' : (usedFor ?? envRow.environmentName),
        usedFor,
        operationalStatus: envRow.operationalStatus,
        ownedBy: envRow.ownedBy,
        supportGroup: envRow.supportGroup,
        healthStatus: h.status,
        inDowntime: h.inDowntime,
        acknowledged: h.acknowledged,
        degraded: h.degraded,
        componentCount: h.componentCount,
        lastSyncedAt: envRow.lastSyncedAt.toISOString(),
        snowDeepLink: envRow.snowDeepLink,
      };
    });

    // Load Data Interfaces (returned separately so UI keeps them HIDDEN BY DEFAULT!)
    const diTypes = Array.from(
      new Set(
        schema.relations
          .filter((r) => r.enabled && r.role === 'data_interface')
          .map((r) => r.relationType)
          .filter(Boolean),
      ),
    );
    const diRels =
      diTypes.length > 0
        ? await db.select().from(cmdbRelations).where(inArray(cmdbRelations.relationType, diTypes))
        : [];
    const appDiRels = diRels.filter(
      (r) => r.parentSysId === row.sysId || r.childSysId === row.sysId,
    );
    const diSysIds = Array.from(
      new Set(appDiRels.map((r) => (r.parentSysId === row.sysId ? r.childSysId : r.parentSysId))),
    );
    const diItems =
      diSysIds.length > 0
        ? await db.select().from(cmdbItems).where(inArray(cmdbItems.sysId, diSysIds))
        : [];
    const diBySysId = new Map(diItems.map((i) => [i.sysId, i]));

    const allCounterpartSysIds = Array.from(
      new Set(
        diRels
          .filter((r) => diSysIds.includes(r.parentSysId) || diSysIds.includes(r.childSysId))
          .flatMap((r) => [r.parentSysId, r.childSysId])
          .filter((sid) => sid !== row.sysId && !diSysIds.includes(sid)),
      ),
    );
    const counterpartRows =
      allCounterpartSysIds.length > 0
        ? await db.select().from(cmdbItems).where(inArray(cmdbItems.sysId, allCounterpartSysIds))
        : [];
    const cpBySysId = new Map(counterpartRows.map((c) => [c.sysId, c]));

    const dataInterfaces: DataInterfaceFlow[] = [];
    for (const rel of appDiRels) {
      const isInbound = rel.parentSysId === row.sysId; // BA receives from DI (BA=parent, DI=child)
      const diSysId = isInbound ? rel.childSysId : rel.parentSysId;
      const diItem = diBySysId.get(diSysId);
      if (!diItem) continue;

      const cpRel = diRels.find(
        (r) =>
          r !== rel &&
          (r.parentSysId === diSysId || r.childSysId === diSysId) &&
          r.parentSysId !== row.sysId &&
          r.childSysId !== row.sysId,
      );
      const cpSysId = cpRel
        ? cpRel.parentSysId === diSysId
          ? cpRel.childSysId
          : cpRel.parentSysId
        : null;
      const cp = cpSysId ? cpBySysId.get(cpSysId) : undefined;

      dataInterfaces.push({
        sysId: diItem.sysId,
        name: diItem.name,
        direction: isInbound ? 'inbound' : 'outbound',
        counterpartAppSysId: cp?.sysId ?? null,
        counterpartAppName: cp?.name ?? null,
        description: diItem.description,
        snowDeepLink: diItem.snowDeepLink,
      });
    }

    const detailAttrs = (row.attributes as Record<string, unknown>) ?? {};
    const detail: ApplicationDetail = {
      id: row.id,
      sysId: row.sysId,
      name: row.name,
      description: row.description,
      itDomain: row.itDomain,
      businessCriticality: normalizeCriticalityValue(row.businessCriticality),
      operationalStatus: row.operationalStatus,
      ownedBy: row.ownedBy,
      ownedByEmail: row.ownedByEmail,
      itApplicationOwner:
        row.itApplicationOwner?.trim() ||
        extractSnowFieldDisplay(detailAttrs.it_application_owner) ||
        null,
      managedByGroup:
        row.managedByGroup?.trim() || extractSnowFieldDisplay(detailAttrs.managed_by_group) || null,
      supportGroup: row.supportGroup,
      snowDeepLink: row.snowDeepLink,
      healthStatus: rollupApplicationHealth(environments.map((e) => e.healthStatus)),
      inDowntime: environments.some((e) => e.inDowntime),
      acknowledged: environments.some((e) => e.acknowledged),
      degraded: environments.some((e) => e.degraded),
      environments,
      assignedDomains: assignedDomainIds
        .map((did) => domainById.get(did))
        .filter((d): d is (typeof domainRows)[number] => Boolean(d))
        .map((d) => ({ id: d.id, name: d.name })),
      assignedTeams: assignedTeamIds
        .map((tid) => teamById.get(tid))
        .filter((t): t is (typeof teamRows)[number] => Boolean(t))
        .map((t) => ({ id: t.id, name: t.name, domainId: t.domainId })),
      canEdit: canEditApp(user, scope),
      lastSyncedAt: row.lastSyncedAt.toISOString(),
      dataInterfaces,
      attributes: (row.attributes as Record<string, unknown>) ?? {},
    };

    return detail;
  });

  app.post('/api/v1/applications/:id/sync', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };

    const db = getDb();
    const [row] = await db.select().from(cmdbItems).where(eq(cmdbItems.id, id)).limit(1);
    if (!row || row.kind !== 'business_app') {
      return reply.code(404).send({ error: 'Application not found' });
    }

    const [domAppRows, teamAppRows, teamRows] = await Promise.all([
      db.select().from(domainApplications).where(eq(domainApplications.appItemId, row.id)),
      db.select().from(teamApplications).where(eq(teamApplications.appItemId, row.id)),
      db.select().from(teams),
    ]);
    const teamById = new Map(teamRows.map((t) => [t.id, t]));
    const scope: AppScope = {
      domainIds: domAppRows.map((r) => r.domainId),
      teamIds: teamAppRows.map((r) => r.teamId),
      teamDomainIds: teamAppRows
        .map((r) => teamById.get(r.teamId)?.domainId)
        .filter((x): x is string => Boolean(x)),
    };
    if (!canReadApp(user, scope)) return reply.code(403).send({ error: 'Access denied' });

    const [snowRes, centreonCount] = await Promise.all([
      syncApplicationGraph(row.sysId),
      syncCentreonCache(),
    ]);
    return { ok: true, itemCount: snowRes.itemCount, centreonCount };
  });

  // Search unlinked third-party CMDB CIs
  app.get('/api/v1/cmdb/search', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const q = ((req.query as { q?: string }).q ?? '').trim();
    const snow = await getSnowConnector();
    const items = await snow.searchCIs(q, 25);
    return items.map((i) => ({
      ...i,
      inferredIcon: inferIconKey({
        sysClassName: i.sysClassName,
        category: i.category,
        deviceType: extractDeviceType(i.attributes),
        manufacturer: i.manufacturer,
        name: i.name,
        os: i.os,
        isStack: Boolean(i.attributes.is_stack),
      }),
    }));
  });
}
