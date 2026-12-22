import type { FastifyInstance } from 'fastify';
import { and, asc, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import {
  DomainRoleSchema,
  GlobalRoleSchema,
  TeamRoleSchema,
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
  userSessions,
  users,
} from '../db/schema.js';
import {
  requireAuth,
  requireDomainManagementGlobal,
  requireDomainManager,
  requireGlobalAdmin,
  requireTeamManager,
} from '../security/auth.js';
import { recordAudit } from '../services/audit.service.js';

/**
 * Finds an existing user by email or pre-provisions a new INVITED user record
 * so that their first Entra ID OIDC login reconciles and activates all assigned roles.
 */
async function findOrPreprovisionUser(emailRaw: string, displayName?: string) {
  const email = emailRaw.trim().toLowerCase();
  const db = getDb();
  const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing) {
    if (existing.status === 'DISABLED') {
      throw Object.assign(
        new Error('This user account is disabled. Reactivate it in Governance before adding them.'),
        { statusCode: 400 },
      );
    }
    return existing;
  }

  const [created] = await db
    .insert(users)
    .values({
      email,
      displayName: displayName?.trim() || email.split('@')[0] || email,
      status: 'INVITED',
      isLocalAccount: false,
    })
    .returning();
  if (!created) throw new Error('Failed to pre-provision user');
  return created;
}

/**
 * Normalizes a list of ServiceNow Managed By Group filter strings (plus optional legacy
 * single-value fallback): trims whitespace, removes blanks, and deduplicates case-insensitively
 * while preserving insertion order and original casing.
 */
export function normalizeManagedByGroupFilters(
  filters?: string[] | null,
  legacySingle?: string | null,
): string[] {
  const candidates: string[] = [];
  if (Array.isArray(filters)) candidates.push(...filters);
  if (legacySingle && legacySingle.trim()) candidates.push(legacySingle);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function getTeamManagedByGroupFilters(team: {
  snowManagedByGroupFilters?: string[] | null;
  snowManagedByGroupFilter?: string | null;
}): string[] {
  const arr = Array.isArray(team.snowManagedByGroupFilters) ? team.snowManagedByGroupFilters : [];
  if (arr.length > 0) return normalizeManagedByGroupFilters(arr);
  return normalizeManagedByGroupFilters([], team.snowManagedByGroupFilter);
}

/**
 * Additively assigns non-retired Business Applications whose `managed_by_group` matches
 * any of the configured team filters without removing manually assigned applications.
 */
async function assignAppsMatchingManagedByGroups(
  teamId: string,
  filterValues: string[],
): Promise<{ matchedCount: number; addedCount: number }> {
  const normalized = normalizeManagedByGroupFilters(filterValues);
  if (normalized.length === 0) return { matchedCount: 0, addedCount: 0 };
  const needleSet = new Set(normalized.map((v) => v.toLowerCase()));
  const db = getDb();
  const apps = await db
    .select({
      id: cmdbItems.id,
      operationalStatus: cmdbItems.operationalStatus,
      managedByGroup: cmdbItems.managedByGroup,
      attributes: cmdbItems.attributes,
    })
    .from(cmdbItems)
    .where(eq(cmdbItems.kind, 'business_app'));

  const matching = apps.filter((a) => {
    if (a.operationalStatus?.trim().toLowerCase() === 'retired') return false;
    const raw =
      a.managedByGroup ??
      extractSnowFieldDisplay((a.attributes as Record<string, unknown> | null)?.managed_by_group) ??
      '';
    return needleSet.has(raw.trim().toLowerCase());
  });

  let addedCount = 0;
  for (const appRow of matching) {
    const inserted = await db
      .insert(teamApplications)
      .values({ teamId, appItemId: appRow.id })
      .onConflictDoNothing()
      .returning({ appItemId: teamApplications.appItemId });
    if (inserted.length > 0) addedCount += 1;
  }
  return { matchedCount: matching.length, addedCount };
}

export async function governanceRoutes(app: FastifyInstance): Promise<void> {
  // Full overview scoped to what the current user manages/can assign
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
      if (!s) {
        s = new Set();
        domIdsByUser.set(m.userId, s);
      }
      s.add(m.domainId);
    }
    for (const m of allTeamMembers) {
      let ts = teamIdsByUser.get(m.userId);
      if (!ts) {
        ts = new Set();
        teamIdsByUser.set(m.userId, ts);
      }
      ts.add(m.teamId);
      const dId = teamDomainById.get(m.teamId);
      if (dId) {
        let ds = domIdsByUser.get(m.userId);
        if (!ds) {
          ds = new Set();
          domIdsByUser.set(m.userId, ds);
        }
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
    const availableSnowItDomains = Array.from(itDomainCounts.entries())
      .map(([value, appCount]) => ({ value, appCount }))
      .sort((a, b) => a.value.localeCompare(b.value));
    const availableSnowManagedByGroups = Array.from(managedByGroupCounts.entries())
      .map(([value, appCount]) => ({ value, appCount }))
      .sort((a, b) => a.value.localeCompare(b.value));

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
      availableSnowItDomains,
      availableSnowManagedByGroups,
    };
  });

  // Global role management (Global Admin only)
  app.put('/api/v1/governance/users/:userId/global-role', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const { userId } = req.params as { userId: string };
    const parsed = z.object({ globalRole: GlobalRoleSchema.nullable() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid global role' });

    const db = getDb();
    await db
      .update(users)
      .set({ globalRole: parsed.data.globalRole, updatedAt: new Date() })
      .where(eq(users.id, userId));

    await recordAudit({
      actor: admin,
      action: 'governance.global_role_updated',
      targetType: 'user',
      targetId: userId,
      metadata: { globalRole: parsed.data.globalRole },
    });
    return { ok: true };
  });

  // Pre-provision user directly with optional global role (Global Admin only)
  app.post('/api/v1/governance/users/invite', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = z
      .object({
        email: z.string().email(),
        displayName: z.string().optional(),
        globalRole: GlobalRoleSchema.nullable().default(null),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid user invite payload' });

    const invited = await findOrPreprovisionUser(parsed.data.email, parsed.data.displayName);
    if (parsed.data.globalRole !== null) {
      const db = getDb();
      await db
        .update(users)
        .set({ globalRole: parsed.data.globalRole, updatedAt: new Date() })
        .where(eq(users.id, invited.id));
    }
    await recordAudit({
      actor: admin,
      action: 'governance.user_invited',
      targetType: 'user',
      targetId: invited.id,
      metadata: { email: invited.email, globalRole: parsed.data.globalRole },
    });
    return { user: invited };
  });

  // Enable / disable user account (Global Admin only)
  app.patch('/api/v1/governance/users/:userId/status', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const { userId } = req.params as { userId: string };
    const parsed = z.object({ status: z.enum(['ACTIVE', 'DISABLED']) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid user status payload' });

    if (userId === admin.id && parsed.data.status === 'DISABLED') {
      return reply.code(400).send({ error: 'Cannot disable your own account' });
    }

    const db = getDb();
    const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!target) return reply.code(404).send({ error: 'User not found' });

    if (
      parsed.data.status === 'DISABLED' &&
      target.status === 'ACTIVE' &&
      target.globalRole === 'GLOBAL_ADMIN'
    ) {
      const activeAdmins = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.status, 'ACTIVE'), eq(users.globalRole, 'GLOBAL_ADMIN')));
      if (activeAdmins.length <= 1) {
        return reply
          .code(400)
          .send({ error: 'Cannot disable the last active Global Administrator' });
      }
    }

    const nextStatus =
      parsed.data.status === 'DISABLED'
        ? 'DISABLED'
        : !target.lastLoginAt && !target.isLocalAccount && !target.oidcSubject
          ? 'INVITED'
          : 'ACTIVE';

    await db
      .update(users)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(eq(users.id, userId));

    if (nextStatus === 'DISABLED') {
      await db
        .delete(userSessions)
        .where(or(eq(userSessions.userId, userId), eq(userSessions.impersonatedUserId, userId)));
    }

    await recordAudit({
      actor: admin,
      action:
        nextStatus === 'DISABLED' ? 'governance.user_disabled' : 'governance.user_reactivated',
      targetType: 'user',
      targetId: userId,
      metadata: {
        email: target.email,
        previousStatus: target.status,
        nextStatus,
      },
    });

    return { ok: true, status: nextStatus };
  });

  // Permanently delete user account (Global Admin only)
  app.delete('/api/v1/governance/users/:userId', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const { userId } = req.params as { userId: string };

    if (userId === admin.id) {
      return reply.code(400).send({ error: 'Cannot delete your own account' });
    }

    const db = getDb();
    const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!target) return reply.code(404).send({ error: 'User not found' });

    if (target.status === 'ACTIVE' && target.globalRole === 'GLOBAL_ADMIN') {
      const activeAdmins = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.status, 'ACTIVE'), eq(users.globalRole, 'GLOBAL_ADMIN')));
      if (activeAdmins.length <= 1) {
        return reply
          .code(400)
          .send({ error: 'Cannot delete the last active Global Administrator' });
      }
    }

    await db.delete(users).where(eq(users.id, userId));

    await recordAudit({
      actor: admin,
      action: 'governance.user_deleted',
      targetType: 'user',
      targetId: userId,
      metadata: {
        email: target.email,
        displayName: target.displayName,
        previousStatus: target.status,
        globalRole: target.globalRole,
      },
    });

    return { ok: true };
  });

  // Domains CRUD (Global Admin only)
  app.post('/api/v1/governance/domains', async (req, reply) => {
    const admin = requireDomainManagementGlobal(req, reply);
    if (!admin) return;
    const parsed = z
      .object({
        name: z.string().min(2).max(120),
        description: z.string().max(400).optional(),
        snowItDomainFilter: z.string().max(120).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid domain payload' });

    const db = getDb();
    const [created] = await db
      .insert(domains)
      .values({
        name: parsed.data.name.trim(),
        description: parsed.data.description?.trim() ?? null,
        snowItDomainFilter: parsed.data.snowItDomainFilter?.trim() ?? null,
      })
      .returning();

    await recordAudit({
      actor: admin,
      action: 'governance.domain_created',
      targetType: 'domain',
      targetId: created?.id,
      metadata: { name: created?.name },
    });
    return reply.code(201).send(created);
  });

  app.patch('/api/v1/governance/domains/:domainId', async (req, reply) => {
    const admin = requireDomainManagementGlobal(req, reply);
    if (!admin) return;
    const { domainId } = req.params as { domainId: string };
    const parsed = z
      .object({
        name: z.string().min(2).max(120).optional(),
        description: z.string().max(400).nullable().optional(),
        snowItDomainFilter: z.string().max(120).nullable().optional(),
        autoAssignMatchingApps: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid domain update payload' });

    const db = getDb();
    const [existing] = await db.select().from(domains).where(eq(domains.id, domainId)).limit(1);
    if (!existing) return reply.code(404).send({ error: 'Domain not found' });

    const nextName = parsed.data.name !== undefined ? parsed.data.name.trim() : existing.name;
    if (nextName.length < 2) {
      return reply.code(400).send({ error: 'Domain name must be at least 2 characters' });
    }
    const nextFilter =
      parsed.data.snowItDomainFilter !== undefined
        ? parsed.data.snowItDomainFilter?.trim() || null
        : existing.snowItDomainFilter;

    try {
      const [updated] = await db
        .update(domains)
        .set({
          name: nextName,
          description:
            parsed.data.description !== undefined
              ? (parsed.data.description?.trim() ?? null)
              : existing.description,
          snowItDomainFilter: nextFilter,
          updatedAt: new Date(),
        })
        .where(eq(domains.id, domainId))
        .returning();

      let autoAssignedCount = 0;
      if (parsed.data.autoAssignMatchingApps && nextFilter) {
        const needle = nextFilter.toLowerCase();
        const apps = await db
          .select({ id: cmdbItems.id, itDomain: cmdbItems.itDomain })
          .from(cmdbItems)
          .where(eq(cmdbItems.kind, 'business_app'));
        const matching = apps.filter((a) => a.itDomain?.trim().toLowerCase() === needle);
        for (const appRow of matching) {
          const inserted = await db
            .insert(domainApplications)
            .values({ domainId, appItemId: appRow.id })
            .onConflictDoNothing()
            .returning({ appItemId: domainApplications.appItemId });
          if (inserted.length > 0) autoAssignedCount += 1;
        }
      }

      await recordAudit({
        actor: admin,
        action: 'governance.domain_updated',
        targetType: 'domain',
        targetId: domainId,
        metadata: {
          name: updated?.name,
          snowItDomainFilter: nextFilter,
          autoAssignMatchingApps: Boolean(parsed.data.autoAssignMatchingApps),
          autoAssignedCount,
        },
      });
      return { ...updated, autoAssignedCount };
    } catch (err) {
      const pgCode =
        (err as { code?: string; cause?: { code?: string } })?.code ??
        (err as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === '23505') {
        return reply.code(409).send({ error: 'A domain with this name already exists' });
      }
      throw err;
    }
  });

  app.post('/api/v1/governance/domains/:domainId/sync-apps-from-filter', async (req, reply) => {
    const { domainId } = req.params as { domainId: string };
    const actor = requireDomainManager(req, reply, domainId);
    if (!actor) return;

    const db = getDb();
    const [domain] = await db.select().from(domains).where(eq(domains.id, domainId)).limit(1);
    if (!domain) return reply.code(404).send({ error: 'Domain not found' });
    if (!domain.snowItDomainFilter?.trim()) {
      return reply.code(400).send({ error: 'No ServiceNow IT Domain filter configured' });
    }

    const needle = domain.snowItDomainFilter.trim().toLowerCase();
    const apps = await db
      .select({ id: cmdbItems.id, itDomain: cmdbItems.itDomain })
      .from(cmdbItems)
      .where(eq(cmdbItems.kind, 'business_app'));
    const matching = apps.filter((a) => a.itDomain?.trim().toLowerCase() === needle);

    let addedCount = 0;
    for (const appRow of matching) {
      const inserted = await db
        .insert(domainApplications)
        .values({ domainId, appItemId: appRow.id })
        .onConflictDoNothing()
        .returning({ appItemId: domainApplications.appItemId });
      if (inserted.length > 0) addedCount += 1;
    }

    await recordAudit({
      actor,
      action: 'governance.domain_apps_auto_assigned',
      targetType: 'domain',
      targetId: domainId,
      metadata: { filter: domain.snowItDomainFilter, matchedCount: matching.length, addedCount },
    });

    return { ok: true, matchedCount: matching.length, addedCount };
  });

  app.delete('/api/v1/governance/domains/:domainId', async (req, reply) => {
    const admin = requireDomainManagementGlobal(req, reply);
    if (!admin) return;
    const { domainId } = req.params as { domainId: string };
    const db = getDb();
    await db.delete(domains).where(eq(domains.id, domainId));
    await recordAudit({
      actor: admin,
      action: 'governance.domain_deleted',
      targetType: 'domain',
      targetId: domainId,
    });
    return { ok: true };
  });

  // Domain members (multi-domain, email pre-provisioning supported)
  app.post('/api/v1/governance/domains/:domainId/members', async (req, reply) => {
    const { domainId } = req.params as { domainId: string };
    const parsed = z
      .object({
        email: z.string().email(),
        displayName: z.string().optional(),
        role: DomainRoleSchema,
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid domain member payload' });

    // Only GLOBAL_ADMIN can assign DOMAIN_MANAGER; DOMAIN_MANAGER can add DOMAIN_VIEWER
    const actor =
      parsed.data.role === 'DOMAIN_MANAGER'
        ? requireGlobalAdmin(req, reply)
        : requireDomainManager(req, reply, domainId);
    if (!actor) return;

    const targetUser = await findOrPreprovisionUser(parsed.data.email, parsed.data.displayName);
    const db = getDb();
    await db
      .insert(domainMemberships)
      .values({ domainId, userId: targetUser.id, role: parsed.data.role })
      .onConflictDoUpdate({
        target: [domainMemberships.domainId, domainMemberships.userId],
        set: { role: parsed.data.role },
      });

    await recordAudit({
      actor,
      action: 'governance.domain_member_added',
      targetType: 'domain',
      targetId: domainId,
      metadata: { email: targetUser.email, role: parsed.data.role, status: targetUser.status },
    });
    return {
      ok: true,
      user: { id: targetUser.id, email: targetUser.email, status: targetUser.status },
    };
  });

  app.delete('/api/v1/governance/domains/:domainId/members/:userId', async (req, reply) => {
    const { domainId, userId } = req.params as { domainId: string; userId: string };
    const actor = requireDomainManager(req, reply, domainId);
    if (!actor) return;

    const db = getDb();
    await db
      .delete(domainMemberships)
      .where(and(eq(domainMemberships.domainId, domainId), eq(domainMemberships.userId, userId)));
    return { ok: true };
  });

  // Teams CRUD (Domain Manager or Global Admin)
  app.post('/api/v1/governance/domains/:domainId/teams', async (req, reply) => {
    const { domainId } = req.params as { domainId: string };
    const actor = requireDomainManager(req, reply, domainId);
    if (!actor) return;

    const parsed = z
      .object({
        name: z.string().min(2).max(120),
        description: z.string().max(400).optional(),
        snowManagedByGroupFilter: z.string().max(160).nullable().optional(),
        snowManagedByGroupFilters: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
        autoAssignMatchingApps: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid team payload' });

    const filters =
      parsed.data.snowManagedByGroupFilters !== undefined
        ? normalizeManagedByGroupFilters(parsed.data.snowManagedByGroupFilters)
        : normalizeManagedByGroupFilters([], parsed.data.snowManagedByGroupFilter);
    const db = getDb();
    const [created] = await db
      .insert(teams)
      .values({
        domainId,
        name: parsed.data.name.trim(),
        description: parsed.data.description?.trim() ?? null,
        snowManagedByGroupFilter: filters[0] ?? null,
        snowManagedByGroupFilters: filters,
      })
      .returning();

    let autoAssignedCount = 0;
    if (created && parsed.data.autoAssignMatchingApps && filters.length > 0) {
      const res = await assignAppsMatchingManagedByGroups(created.id, filters);
      autoAssignedCount = res.addedCount;
    }

    await recordAudit({
      actor,
      action: 'governance.team_created',
      targetType: 'team',
      targetId: created?.id,
      metadata: {
        domainId,
        name: created?.name,
        snowManagedByGroupFilters: filters,
        autoAssignedCount,
      },
    });
    return reply.code(201).send({
      ...created,
      snowManagedByGroupFilter: filters[0] ?? null,
      snowManagedByGroupFilters: filters,
      autoAssignedCount,
    });
  });

  app.patch('/api/v1/governance/teams/:teamId', async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const db = getDb();
    const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1);
    if (!team) return reply.code(404).send({ error: 'Team not found' });

    const actor = requireDomainManager(req, reply, team.domainId);
    if (!actor) return;

    const parsed = z
      .object({
        name: z.string().min(2).max(120).optional(),
        description: z.string().max(400).nullable().optional(),
        snowManagedByGroupFilter: z.string().max(160).nullable().optional(),
        snowManagedByGroupFilters: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
        autoAssignMatchingApps: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid team update payload' });

    const nextName = parsed.data.name !== undefined ? parsed.data.name.trim() : team.name;
    if (nextName.length < 2) {
      return reply.code(400).send({ error: 'Team name must be at least 2 characters' });
    }
    const nextFilters =
      parsed.data.snowManagedByGroupFilters !== undefined
        ? normalizeManagedByGroupFilters(parsed.data.snowManagedByGroupFilters)
        : parsed.data.snowManagedByGroupFilter !== undefined
          ? normalizeManagedByGroupFilters([], parsed.data.snowManagedByGroupFilter)
          : getTeamManagedByGroupFilters(team);

    try {
      const [updated] = await db
        .update(teams)
        .set({
          name: nextName,
          description:
            parsed.data.description !== undefined
              ? (parsed.data.description?.trim() ?? null)
              : team.description,
          snowManagedByGroupFilter: nextFilters[0] ?? null,
          snowManagedByGroupFilters: nextFilters,
          updatedAt: new Date(),
        })
        .where(eq(teams.id, teamId))
        .returning();

      let autoAssignedCount = 0;
      if (parsed.data.autoAssignMatchingApps && nextFilters.length > 0) {
        const res = await assignAppsMatchingManagedByGroups(teamId, nextFilters);
        autoAssignedCount = res.addedCount;
      }

      await recordAudit({
        actor,
        action: 'governance.team_updated',
        targetType: 'team',
        targetId: teamId,
        metadata: {
          domainId: team.domainId,
          name: updated?.name,
          snowManagedByGroupFilters: nextFilters,
          autoAssignMatchingApps: Boolean(parsed.data.autoAssignMatchingApps),
          autoAssignedCount,
        },
      });
      return {
        ...updated,
        snowManagedByGroupFilter: nextFilters[0] ?? null,
        snowManagedByGroupFilters: nextFilters,
        autoAssignedCount,
      };
    } catch (err) {
      const pgCode =
        (err as { code?: string; cause?: { code?: string } })?.code ??
        (err as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === '23505') {
        return reply
          .code(409)
          .send({ error: 'A team with this name already exists in this domain' });
      }
      throw err;
    }
  });

  app.post('/api/v1/governance/teams/:teamId/sync-apps-from-filter', async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const db = getDb();
    const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1);
    if (!team) return reply.code(404).send({ error: 'Team not found' });

    const actor = requireTeamManager(req, reply, teamId, team.domainId);
    if (!actor) return;

    const filters = getTeamManagedByGroupFilters(team);
    if (filters.length === 0) {
      return reply.code(400).send({ error: 'No ServiceNow Managed By Group filters configured' });
    }

    const { matchedCount, addedCount } = await assignAppsMatchingManagedByGroups(teamId, filters);

    await recordAudit({
      actor,
      action: 'governance.team_apps_auto_assigned',
      targetType: 'team',
      targetId: teamId,
      metadata: {
        filters,
        matchedCount,
        addedCount,
      },
    });

    return { ok: true, matchedCount, addedCount };
  });

  app.delete('/api/v1/governance/teams/:teamId', async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const db = getDb();
    const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1);
    if (!team) return reply.code(404).send({ error: 'Team not found' });

    const actor = requireDomainManager(req, reply, team.domainId);
    if (!actor) return;

    await db.delete(teams).where(eq(teams.id, teamId));
    return { ok: true };
  });

  // Team members (multi-team, email pre-provisioning by Team Manager / Domain Manager / Global Admin)
  app.post('/api/v1/governance/teams/:teamId/members', async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const db = getDb();
    const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1);
    if (!team) return reply.code(404).send({ error: 'Team not found' });

    const actor = requireTeamManager(req, reply, teamId, team.domainId);
    if (!actor) return;

    const parsed = z
      .object({
        email: z.string().email(),
        displayName: z.string().optional(),
        role: TeamRoleSchema,
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid team member payload' });

    const targetUser = await findOrPreprovisionUser(parsed.data.email, parsed.data.displayName);
    await db
      .insert(teamMemberships)
      .values({ teamId, userId: targetUser.id, role: parsed.data.role })
      .onConflictDoUpdate({
        target: [teamMemberships.teamId, teamMemberships.userId],
        set: { role: parsed.data.role },
      });

    await recordAudit({
      actor,
      action: 'governance.team_member_added',
      targetType: 'team',
      targetId: teamId,
      metadata: {
        email: targetUser.email,
        role: parsed.data.role,
        preprovisioned: targetUser.status === 'INVITED',
      },
    });
    return {
      ok: true,
      user: { id: targetUser.id, email: targetUser.email, status: targetUser.status },
    };
  });

  app.delete('/api/v1/governance/teams/:teamId/members/:userId', async (req, reply) => {
    const { teamId, userId } = req.params as { teamId: string; userId: string };
    const db = getDb();
    const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1);
    if (!team) return reply.code(404).send({ error: 'Team not found' });

    const actor = requireTeamManager(req, reply, teamId, team.domainId);
    if (!actor) return;

    await db
      .delete(teamMemberships)
      .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.userId, userId)));
    return { ok: true };
  });

  // Assign Business App to Domain (Global Admin, Global Editor, or Domain Manager)
  app.post('/api/v1/governance/domains/:domainId/apps', async (req, reply) => {
    const { domainId } = req.params as { domainId: string };
    const actor = requireDomainManager(req, reply, domainId);
    if (!actor) return;

    const parsed = z.object({ appItemId: z.string().uuid() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid app assignment' });

    const db = getDb();
    await db
      .insert(domainApplications)
      .values({ domainId, appItemId: parsed.data.appItemId })
      .onConflictDoNothing();

    await recordAudit({
      actor,
      action: 'governance.domain_app_assigned',
      targetType: 'domain',
      targetId: domainId,
      metadata: { appItemId: parsed.data.appItemId },
    });
    return { ok: true };
  });

  app.delete('/api/v1/governance/domains/:domainId/apps/:appItemId', async (req, reply) => {
    const { domainId, appItemId } = req.params as { domainId: string; appItemId: string };
    const actor = requireDomainManager(req, reply, domainId);
    if (!actor) return;

    const db = getDb();
    await db
      .delete(domainApplications)
      .where(
        and(eq(domainApplications.domainId, domainId), eq(domainApplications.appItemId, appItemId)),
      );
    return { ok: true };
  });

  // Assign Business App to Team (Global Admin, Global Editor, or parent Domain Manager)
  app.post('/api/v1/governance/teams/:teamId/apps', async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const db = getDb();
    const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1);
    if (!team) return reply.code(404).send({ error: 'Team not found' });

    const actor = requireDomainManager(req, reply, team.domainId);
    if (!actor) return;

    const parsed = z.object({ appItemId: z.string().uuid() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid app assignment' });

    await db
      .insert(teamApplications)
      .values({ teamId, appItemId: parsed.data.appItemId })
      .onConflictDoNothing();
    await db
      .insert(domainApplications)
      .values({ domainId: team.domainId, appItemId: parsed.data.appItemId })
      .onConflictDoNothing();

    await recordAudit({
      actor,
      action: 'governance.team_app_assigned',
      targetType: 'team',
      targetId: teamId,
      metadata: { appItemId: parsed.data.appItemId },
    });
    return { ok: true };
  });

  app.delete('/api/v1/governance/teams/:teamId/apps/:appItemId', async (req, reply) => {
    const { teamId, appItemId } = req.params as { teamId: string; appItemId: string };
    const db = getDb();
    const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1);
    if (!team) return reply.code(404).send({ error: 'Team not found' });

    const actor = requireDomainManager(req, reply, team.domainId);
    if (!actor) return;

    await db
      .delete(teamApplications)
      .where(and(eq(teamApplications.teamId, teamId), eq(teamApplications.appItemId, appItemId)));
    return { ok: true };
  });
}
