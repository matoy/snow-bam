import type { FastifyInstance } from 'fastify';
import {
  CatalogFiltersSchema,
  canEditApp,
  extractSnowFieldDisplay,
  rollupApplicationHealth,
  type AppScope,
  type ApplicationSummary,
} from '@snow-bam/shared';
import type { cmdbItems, domains, teams } from '../../db/schema.js';
import { requireAuth } from '../../security/auth.js';
import {
  loadScopedApplicationContext,
  paginateList,
  resolveEnvUsedFor,
} from '../../services/application-catalog.service.js';
import { computeEnvironmentsHealthBatch } from '../../services/diagram.service.js';
import { buildEnvironmentCards, normalizeCriticalityValue } from './helpers.js';

export async function applicationsCatalogRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/applications', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;

    const filtersParsed = CatalogFiltersSchema.safeParse(req.query);
    if (!filtersParsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid catalog filters', issues: filtersParsed.error.issues });
    }
    const filters = filtersParsed.data;

    const { snowCfg, domainById, teamById, readableApps } =
      await loadScopedApplicationContext(user);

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
      row: typeof cmdbItems.$inferSelect;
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

    for (const entry of readableApps) {
      const { row, assignedDomainIds, assignedTeamIds, teamDomainIds, scope, envItems } = entry;
      const attrs = row.attributes as Record<string, unknown> | null;
      const normalizedCriticality = normalizeCriticalityValue(row.businessCriticality);
      const managedByGroup =
        row.managedByGroup?.trim() || extractSnowFieldDisplay(attrs?.managed_by_group) || null;
      const itApplicationOwner =
        row.itApplicationOwner?.trim() ||
        extractSnowFieldDisplay(attrs?.it_application_owner) ||
        null;

      if (row.itDomain?.trim()) facetDomains.add(row.itDomain.trim());
      if (normalizedCriticality) facetCriticalities.add(normalizedCriticality);
      if (row.operationalStatus?.trim()) facetStatuses.add(row.operationalStatus.trim());
      if (row.supportGroup?.trim()) facetSupportGroups.add(row.supportGroup.trim());
      if (managedByGroup) facetManagedByGroups.add(managedByGroup);
      if (row.ownedBy?.trim()) facetOwners.add(row.ownedBy.trim());
      if (itApplicationOwner) facetItApplicationOwners.add(itApplicationOwner);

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

      const isFallbackAppEnv = entry.isFallbackAppEnv;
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
      const environments = buildEnvironmentCards(envItems, healthByEnvId, entry.isFallbackAppEnv);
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
          .filter((d): d is typeof domains.$inferSelect => Boolean(d))
          .map((d) => ({ id: d.id, name: d.name })),
        assignedTeams: assignedTeamIds
          .map((id) => teamById.get(id))
          .filter((t): t is typeof teams.$inferSelect => Boolean(t))
          .map((t) => ({ id: t.id, name: t.name, domainId: t.domainId })),
        canEdit: canEditApp(user, scope),
        lastSyncedAt: row.lastSyncedAt.toISOString(),
      });
    }

    const sorted = results.sort((a, b) => a.name.localeCompare(b.name));
    const paged = paginateList(sorted, filters.page, filters.pageSize);
    const usedForOptions = Array.from(usedForCountsByLower.values()).sort((a, b) =>
      a.value.localeCompare(b.value),
    );

    return {
      applications: paged.items,
      total: sorted.length,
      ...(paged.pagination ? { pagination: paged.pagination } : {}),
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
}
