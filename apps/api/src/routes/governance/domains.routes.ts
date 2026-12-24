import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { DomainRoleSchema } from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import { cmdbItems, domainApplications, domainMemberships, domains } from '../../db/schema.js';
import {
  requireDomainManagementGlobal,
  requireAuth,
  requireDomainManager,
  requireGlobalAdmin,
} from '../../security/auth.js';
import { recordAudit } from '../../services/audit.service.js';
import { findOrPreprovisionUser } from './helpers.js';

export const CreateDomainSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(400).optional(),
  snowItDomainFilter: z.string().max(120).optional(),
});

export const UpdateDomainSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(400).nullable().optional(),
  snowItDomainFilter: z.string().max(120).nullable().optional(),
  autoAssignMatchingApps: z.boolean().optional(),
});

export const AddDomainMemberSchema = z.object({
  email: z.string().email(),
  displayName: z.string().optional(),
  role: DomainRoleSchema,
});

export const AppItemBodySchema = z.object({ appItemId: z.string().uuid() });

export async function governanceDomainRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/governance/domains', async (req, reply) => {
    const admin = requireDomainManagementGlobal(req, reply);
    if (!admin) return;
    const parsed = CreateDomainSchema.safeParse(req.body);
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
    const parsed = UpdateDomainSchema.safeParse(req.body);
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

  app.post('/api/v1/governance/domains/:domainId/members', async (req, reply) => {
    if (!requireAuth(req, reply)) return;
    const { domainId } = req.params as { domainId: string };
    const parsed = AddDomainMemberSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid domain member payload' });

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

  app.post('/api/v1/governance/domains/:domainId/apps', async (req, reply) => {
    const { domainId } = req.params as { domainId: string };
    const actor = requireDomainManager(req, reply, domainId);
    if (!actor) return;
    const parsed = AppItemBodySchema.safeParse(req.body);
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
}
