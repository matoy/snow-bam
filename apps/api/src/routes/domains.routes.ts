import type { FastifyInstance } from 'fastify';
import { asc, eq, inArray } from 'drizzle-orm';
import {
  canAssignAppsGlobally,
  canManageDomainApps,
  canManageDomains,
  canReadApp,
  extractSnowFieldDisplay,
  isDomainManager,
  isTeamManager,
  resolveEffectiveCmdbSchema,
  rollupApplicationHealth,
  type AppScope,
  type HealthStatus,
} from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  cmdbItems,
  cmdbRelations,
  domainApplications,
  domainMemberships,
  domains,
  teamApplications,
  teamMemberships,
  teams,
  users,
} from '../db/schema.js';
import { requireAuth } from '../security/auth.js';
import { getServiceNowConfig } from '../services/settings.service.js';
import {
  computeEnvironmentsHealthBatch,
  type EnvironmentHealthSummary,
} from '../services/diagram.service.js';
import { normalizeCriticalityValue } from './applications.routes.js';

/**
 * Resolves the ServiceNow `used_for` classification for an environment Business Service.
 * Returns `null` for fallback Business App entries without child Business Services.
 */
export function resolveEnvUsedFor(env: {
  kind: string;
  environmentName: string | null;
  attributes: unknown;
}): string | null {
  if (env.kind === 'business_app') return null;
  const fromAttr = extractSnowFieldDisplay(
    (env.attributes as Record<string, unknown> | null)?.used_for,
  );
  if (fromAttr) return fromAttr;
  const trimmed = env.environmentName?.trim();
  return trimmed || null;
}

export async function domainsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/domains', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;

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

    const [
      allDomains,
      allTeams,
      allDomMembers,
      allTeamMembers,
      allApps,
      domApps,
      teamApps,
      envRels,
    ] = await Promise.all([
      db.select().from(domains).orderBy(asc(domains.name)),
      db.select().from(teams).orderBy(asc(teams.name)),
      db
        .select({
          domainId: domainMemberships.domainId,
          userId: domainMemberships.userId,
          role: domainMemberships.role,
          email: users.email,
          displayName: users.displayName,
        })
        .from(domainMemberships)
        .innerJoin(users, eq(users.id, domainMemberships.userId)),
      db
        .select({
          teamId: teamMemberships.teamId,
          userId: teamMemberships.userId,
        })
        .from(teamMemberships),
      db.select().from(cmdbItems).where(eq(cmdbItems.kind, 'business_app')),
      db.select().from(domainApplications),
      db.select().from(teamApplications),
      appToEnvTypes.length > 0
        ? db.select().from(cmdbRelations).where(inArray(cmdbRelations.relationType, appToEnvTypes))
        : Promise.resolve([]),
    ]);

    const teamById = new Map(allTeams.map((t) => [t.id, t]));
    const domIdsByApp = new Map<string, string[]>();
    for (const r of domApps) {
      const list = domIdsByApp.get(r.appItemId);
      if (list) list.push(r.domainId);
      else domIdsByApp.set(r.appItemId, [r.domainId]);
    }
    const teamIdsByApp = new Map<string, string[]>();
    for (const r of teamApps) {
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
    const domMembersByDomain = new Map<string, typeof allDomMembers>();
    for (const m of allDomMembers) {
      const list = domMembersByDomain.get(m.domainId);
      if (list) list.push(m);
      else domMembersByDomain.set(m.domainId, [m]);
    }
    const teamMemberCountByTeam = new Map<string, number>();
    for (const m of allTeamMembers) {
      teamMemberCountByTeam.set(m.teamId, (teamMemberCountByTeam.get(m.teamId) ?? 0) + 1);
    }

    const envSysIds = Array.from(new Set(envRels.map((r) => r.childSysId)));
    const envItemRows =
      envSysIds.length > 0
        ? await db.select().from(cmdbItems).where(inArray(cmdbItems.sysId, envSysIds))
        : [];
    const envBySysId = new Map(envItemRows.map((e) => [e.sysId, e]));

    const visibleAppEntries: Array<{
      row: (typeof allApps)[number];
      assignedDomainIds: string[];
      assignedTeamIds: string[];
      teamDomainIds: string[];
      evalItems: Array<typeof cmdbItems.$inferSelect>;
    }> = [];
    const envsToEvaluate = new Map<string, typeof cmdbItems.$inferSelect>();

    for (const row of allApps) {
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

      const childEnvSysIds = envSysIdsByApp.get(row.sysId) ?? [];
      const envItems = childEnvSysIds
        .map((sid) => envBySysId.get(sid))
        .filter(
          (e): e is typeof cmdbItems.$inferSelect =>
            Boolean(e) && e!.operationalStatus?.trim().toLowerCase() !== 'retired',
        );
      const evalItems = envItems.length > 0 ? envItems : [row];
      for (const item of evalItems) envsToEvaluate.set(item.id, item);

      visibleAppEntries.push({
        row,
        assignedDomainIds,
        assignedTeamIds,
        teamDomainIds,
        evalItems,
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

    // Precompute health once per visible business application
    interface EnvSummaryDto {
      id: string;
      name: string;
      usedFor: string | null;
      healthStatus: HealthStatus;
      inDowntime: boolean;
      acknowledged: boolean;
      degraded: boolean;
    }

    const visibleApps = new Map<
      string,
      {
        id: string;
        sysId: string;
        name: string;
        itDomain: string | null;
        businessCriticality: string | null;
        operationalStatus: string | null;
        healthStatus: HealthStatus;
        inDowntime: boolean;
        acknowledged: boolean;
        degraded: boolean;
        environmentCount: number;
        environments: EnvSummaryDto[];
        snowDeepLink: string | null;
        domainIds: string[];
        teamIds: string[];
      }
    >();

    for (const entry of visibleAppEntries) {
      const { row, assignedDomainIds, assignedTeamIds, teamDomainIds, evalItems } = entry;
      const envStatuses: HealthStatus[] = [];
      const environments: EnvSummaryDto[] = [];
      let inDowntime = false;
      let acknowledged = false;
      let degraded = false;

      for (const envRow of evalItems) {
        const h = healthByEnvId.get(envRow.id) ?? emptyHealth;
        const usedFor = resolveEnvUsedFor(envRow);
        envStatuses.push(h.status);
        if (h.inDowntime) inDowntime = true;
        if (h.acknowledged) acknowledged = true;
        if (h.degraded) degraded = true;

        environments.push({
          id: envRow.id,
          name: envRow.name,
          usedFor,
          healthStatus: h.status,
          inDowntime: h.inDowntime,
          acknowledged: h.acknowledged,
          degraded: h.degraded,
        });
      }

      visibleApps.set(row.id, {
        id: row.id,
        sysId: row.sysId,
        name: row.name,
        itDomain: row.itDomain,
        businessCriticality: normalizeCriticalityValue(row.businessCriticality),
        operationalStatus: row.operationalStatus,
        healthStatus: rollupApplicationHealth(envStatuses),
        inDowntime,
        acknowledged,
        degraded,
        environmentCount: envStatuses.length,
        environments,
        snowDeepLink: row.snowDeepLink,
        domainIds: Array.from(new Set([...assignedDomainIds, ...teamDomainIds])),
        teamIds: assignedTeamIds,
      });
    }

    const canSeeAllDomains =
      canManageDomains(user) || canAssignAppsGlobally(user) || user.globalRole === 'GLOBAL_READER';

    const visibleDomains = allDomains.filter(
      (d) =>
        canSeeAllDomains ||
        user.domainMemberships.some((m) => m.domainId === d.id) ||
        allTeams.some(
          (t) =>
            t.domainId === d.id &&
            (isTeamManager(user, t.id, d.id) ||
              user.teamMemberships.some((m) => m.teamId === t.id)),
        ),
    );

    const usedForCountsByLower = new Map<string, { value: string; count: number }>();
    const seenEnvIds = new Set<string>();

    const payload = visibleDomains.map((d) => {
      const domainTeams = allTeams.filter(
        (t) =>
          t.domainId === d.id &&
          (canSeeAllDomains ||
            user.domainMemberships.some((m) => m.domainId === d.id) ||
            user.teamMemberships.some((m) => m.teamId === t.id)),
      );

      const appsInDomain = Array.from(visibleApps.values())
        .filter((a) => a.domainIds.includes(d.id))
        .sort((a, b) => a.name.localeCompare(b.name));

      for (const a of appsInDomain) {
        for (const env of a.environments) {
          if (env.usedFor && !seenEnvIds.has(env.id)) {
            seenEnvIds.add(env.id);
            const key = env.usedFor.toLowerCase();
            const existing = usedForCountsByLower.get(key);
            if (existing) existing.count += 1;
            else usedForCountsByLower.set(key, { value: env.usedFor, count: 1 });
          }
        }
      }

      const counts = {
        total: appsInDomain.length,
        ok: 0,
        warning: 0,
        critical: 0,
        unmonitored: 0,
        degraded: 0,
        inDowntime: 0,
      };

      for (const a of appsInDomain) {
        if (a.healthStatus === 'OK') counts.ok += 1;
        else if (a.healthStatus === 'WARNING') counts.warning += 1;
        else if (a.healthStatus === 'CRITICAL') counts.critical += 1;
        else counts.unmonitored += 1;
        if (a.degraded) counts.degraded += 1;
        if (a.inDowntime) counts.inDowntime += 1;
      }

      const overallStatus: HealthStatus =
        appsInDomain.length === 0
          ? 'UNMONITORED'
          : rollupApplicationHealth(appsInDomain.map((a) => a.healthStatus));

      const members = domMembersByDomain.get(d.id) ?? [];
      const managers = members
        .filter((m) => m.role === 'DOMAIN_MANAGER')
        .map((m) => ({ userId: m.userId, email: m.email, displayName: m.displayName }));

      return {
        id: d.id,
        name: d.name,
        description: d.description,
        snowItDomainFilter: d.snowItDomainFilter,
        updatedAt: d.updatedAt.toISOString(),
        canManage: isDomainManager(user, d.id),
        canAssignApps: canManageDomainApps(user, d.id),
        managers,
        memberCount: members.length,
        teams: domainTeams.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          memberCount: teamMemberCountByTeam.get(t.id) ?? 0,
          appCount: appsInDomain.filter((a) => a.teamIds.includes(t.id)).length,
        })),
        applications: appsInDomain.map((a) => ({
          id: a.id,
          sysId: a.sysId,
          name: a.name,
          itDomain: a.itDomain,
          businessCriticality: a.businessCriticality,
          operationalStatus: a.operationalStatus,
          healthStatus: a.healthStatus,
          inDowntime: a.inDowntime,
          acknowledged: a.acknowledged,
          degraded: a.degraded,
          environmentCount: a.environmentCount,
          environments: a.environments,
          teamIds: a.teamIds,
          snowDeepLink: a.snowDeepLink,
        })),
        health: {
          status: overallStatus,
          ...counts,
        },
      };
    });

    const availableUsedFor = Array.from(usedForCountsByLower.values()).sort((a, b) =>
      a.value.localeCompare(b.value),
    );

    return { domains: payload, availableUsedFor };
  });
}
