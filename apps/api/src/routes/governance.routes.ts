import type { FastifyInstance } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import {
  canAssignAppsGlobally,
  canManageDomainApps,
  canManageDomains,
  extractSnowFieldDisplay,
  isDomainManager,
  isTeamManager,
} from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  cmdbItems,
  domainApplications,
  domainMemberships,
  domains,
  teamApplications,
  teamMemberships,
  teams,
  users,
} from '../db/schema.js';
import { requireAuth } from '../security/auth.js';
import {
  getTeamManagedByGroupFilters,
  normalizeManagedByGroupFilters,
} from './governance/helpers.js';
import { governanceUserRoutes } from './governance/users.routes.js';
import { governanceDomainRoutes } from './governance/domains.routes.js';
import { governanceTeamRoutes } from './governance/teams.routes.js';

export { normalizeManagedByGroupFilters };

export async function governanceRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/governance/overview', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;

    const db = getDb();
    const [
      allDomains,
      allTeams,
      allDomMembers,
      allTeamMembers,
      allUsers,
      allApps,
      domApps,
      teamApps,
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
          status: users.status,
        })
        .from(domainMemberships)
        .innerJoin(users, eq(users.id, domainMemberships.userId)),
      db
        .select({
          teamId: teamMemberships.teamId,
          userId: teamMemberships.userId,
          role: teamMemberships.role,
          email: users.email,
          displayName: users.displayName,
          status: users.status,
        })
        .from(teamMemberships)
        .innerJoin(users, eq(users.id, teamMemberships.userId)),
      db
        .select({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          status: users.status,
          globalRole: users.globalRole,
          isLocalAccount: users.isLocalAccount,
          oidcSubject: users.oidcSubject,
          lastLoginAt: users.lastLoginAt,
        })
        .from(users)
        .orderBy(asc(users.email)),
      db
        .select({
          id: cmdbItems.id,
          sysId: cmdbItems.sysId,
          name: cmdbItems.name,
          itDomain: cmdbItems.itDomain,
          managedByGroup: cmdbItems.managedByGroup,
          operationalStatus: cmdbItems.operationalStatus,
          attributes: cmdbItems.attributes,
        })
        .from(cmdbItems)
        .where(eq(cmdbItems.kind, 'business_app'))
        .orderBy(asc(cmdbItems.name)),
      db.select().from(domainApplications),
      db.select().from(teamApplications),
    ]);

    const visibleDomains = allDomains.filter(
      (d) =>
        canManageDomains(user) ||
        canAssignAppsGlobally(user) ||
        isDomainManager(user, d.id) ||
        user.domainMemberships.some((m) => m.domainId === d.id) ||
        allTeams.some((t) => t.domainId === d.id && isTeamManager(user, t.id, d.id)),
    );
    const visibleDomainIds = new Set(visibleDomains.map((d) => d.id));
    const visibleTeams = allTeams.filter(
      (t) =>
        visibleDomainIds.has(t.domainId) &&
        (canManageDomains(user) ||
          canAssignAppsGlobally(user) ||
          isDomainManager(user, t.domainId) ||
          isTeamManager(user, t.id, t.domainId) ||
          user.teamMemberships.some((m) => m.teamId === t.id)),
    );

    const canPickUsers =
      canManageDomains(user) ||
      user.domainMemberships.some((m) => m.role === 'DOMAIN_MANAGER') ||
      user.teamMemberships.some((m) => m.role === 'TEAM_MANAGER');

    const activeApps = allApps.filter(
      (a) => a.operationalStatus?.trim().toLowerCase() !== 'retired',
    );
    const teamDomainById = new Map(allTeams.map((t) => [t.id, t.domainId]));
    const domIdsByUser = new Map<string, Set<string>>();
    const teamIdsByUser = new Map<string, Set<string>>();
    for (const m of allDomMembers) {
      let s = domIdsByUser.get(m.userId);
      if (!s) domIdsByUser.set(m.userId, (s = new Set()));
      s.add(m.domainId);
    }
    for (const m of allTeamMembers) {
      let ts = teamIdsByUser.get(m.userId);
      if (!ts) teamIdsByUser.set(m.userId, (ts = new Set()));
      ts.add(m.teamId);
      const dId = teamDomainById.get(m.teamId);
      if (dId) {
        let ds = domIdsByUser.get(m.userId);
        if (!ds) domIdsByUser.set(m.userId, (ds = new Set()));
        ds.add(dId);
      }
    }

    const itDomainCounts = new Map<string, number>();
    const managedByGroupCounts = new Map<string, number>();
    for (const a of activeApps) {
      const val = a.itDomain?.trim();
      if (val) itDomainCounts.set(val, (itDomainCounts.get(val) ?? 0) + 1);
      const mbg = (
        a.managedByGroup ??
        extractSnowFieldDisplay(
          (a.attributes as Record<string, unknown> | null)?.managed_by_group,
        ) ??
        ''
      ).trim();
      if (mbg) managedByGroupCounts.set(mbg, (managedByGroupCounts.get(mbg) ?? 0) + 1);
    }

    return {
      domains: visibleDomains.map((d) => ({
        ...d,
        canManage: isDomainManager(user, d.id),
        canAssignApps: canManageDomainApps(user, d.id),
        members: allDomMembers.filter((m) => m.domainId === d.id),
        appIds: domApps.filter((da) => da.domainId === d.id).map((da) => da.appItemId),
      })),
      teams: visibleTeams.map((t) => {
        const filters = getTeamManagedByGroupFilters(t);
        return {
          ...t,
          snowManagedByGroupFilter: filters[0] ?? null,
          snowManagedByGroupFilters: filters,
          canManageMembers: isTeamManager(user, t.id, t.domainId),
          canAssignApps: canManageDomainApps(user, t.domainId),
          members: allTeamMembers.filter((m) => m.teamId === t.id),
          appIds: teamApps.filter((ta) => ta.teamId === t.id).map((ta) => ta.appItemId),
        };
      }),
      users:
        user.globalRole === 'GLOBAL_ADMIN'
          ? allUsers.map((u) => ({
              id: u.id,
              email: u.email,
              displayName: u.displayName,
              status: u.status,
              globalRole: u.globalRole,
              isLocalAccount: u.isLocalAccount,
              oidcBound: Boolean(u.oidcSubject),
              lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
              domainIds: Array.from(domIdsByUser.get(u.id) ?? []),
              teamIds: Array.from(teamIdsByUser.get(u.id) ?? []),
            }))
          : [],
      directoryUsers: canPickUsers
        ? allUsers
            .filter((u) => u.status !== 'DISABLED')
            .map((u) => ({
              id: u.id,
              email: u.email,
              displayName: u.displayName,
              status: u.status,
            }))
        : [],
      applications:
        canManageDomains(user) ||
        canAssignAppsGlobally(user) ||
        user.domainMemberships.some((m) => m.role === 'DOMAIN_MANAGER')
          ? activeApps.map((a) => ({
              id: a.id,
              sysId: a.sysId,
              name: a.name,
              itDomain: a.itDomain,
            }))
          : [],
      availableSnowItDomains: Array.from(itDomainCounts.entries())
        .map(([value, appCount]) => ({ value, appCount }))
        .sort((a, b) => a.value.localeCompare(b.value)),
      availableSnowManagedByGroups: Array.from(managedByGroupCounts.entries())
        .map(([value, appCount]) => ({ value, appCount }))
        .sort((a, b) => a.value.localeCompare(b.value)),
    };
  });

  await app.register(governanceUserRoutes);
  await app.register(governanceDomainRoutes);
  await app.register(governanceTeamRoutes);
}
