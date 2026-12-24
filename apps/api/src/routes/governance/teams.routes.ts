import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { TeamRoleSchema } from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import { domainApplications, teamApplications, teamMemberships, teams } from '../../db/schema.js';
import { requireDomainManager, requireTeamManager } from '../../security/auth.js';
import { recordAudit } from '../../services/audit.service.js';
import {
  assignAppsMatchingManagedByGroups,
  findOrPreprovisionUser,
  getTeamManagedByGroupFilters,
  normalizeManagedByGroupFilters,
} from './helpers.js';

export const CreateTeamSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(400).optional(),
  snowManagedByGroupFilter: z.string().max(160).nullable().optional(),
  snowManagedByGroupFilters: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
  autoAssignMatchingApps: z.boolean().optional(),
});

export const UpdateTeamSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(400).nullable().optional(),
  snowManagedByGroupFilter: z.string().max(160).nullable().optional(),
  snowManagedByGroupFilters: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
  autoAssignMatchingApps: z.boolean().optional(),
});

export const AddTeamMemberSchema = z.object({
  email: z.string().email(),
  displayName: z.string().optional(),
  role: TeamRoleSchema,
});

export const AppItemBodySchema = z.object({ appItemId: z.string().uuid() });

export async function governanceTeamRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/governance/domains/:domainId/teams', async (req, reply) => {
    const { domainId } = req.params as { domainId: string };
    const actor = requireDomainManager(req, reply, domainId);
    if (!actor) return;

    const parsed = CreateTeamSchema.safeParse(req.body);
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

    const parsed = UpdateTeamSchema.safeParse(req.body);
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
      metadata: { filters, matchedCount, addedCount },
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

  app.post('/api/v1/governance/teams/:teamId/members', async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const db = getDb();
    const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1);
    if (!team) return reply.code(404).send({ error: 'Team not found' });

    const actor = requireTeamManager(req, reply, teamId, team.domainId);
    if (!actor) return;

    const parsed = AddTeamMemberSchema.safeParse(req.body);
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

  app.post('/api/v1/governance/teams/:teamId/apps', async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const db = getDb();
    const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1);
    if (!team) return reply.code(404).send({ error: 'Team not found' });

    const actor = requireDomainManager(req, reply, team.domainId);
    if (!actor) return;
    const parsed = AppItemBodySchema.safeParse(req.body);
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
