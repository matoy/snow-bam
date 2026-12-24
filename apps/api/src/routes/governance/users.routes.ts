import type { FastifyInstance } from 'fastify';
import { and, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import { GlobalRoleSchema } from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import { userSessions, users } from '../../db/schema.js';
import { requireGlobalAdmin } from '../../security/auth.js';
import { recordAudit } from '../../services/audit.service.js';
import { findOrPreprovisionUser } from './helpers.js';

export const UpdateGlobalRoleSchema = z.object({ globalRole: GlobalRoleSchema.nullable() });

export const InviteUserSchema = z.object({
  email: z.string().email(),
  displayName: z.string().optional(),
  globalRole: GlobalRoleSchema.nullable().default(null),
});

export const UpdateUserStatusSchema = z.object({ status: z.enum(['ACTIVE', 'DISABLED']) });

export async function governanceUserRoutes(app: FastifyInstance): Promise<void> {
  app.put('/api/v1/governance/users/:userId/global-role', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const { userId } = req.params as { userId: string };
    const parsed = UpdateGlobalRoleSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid global role' });

    const db = getDb();
    const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!target) return reply.code(404).send({ error: 'User not found' });

    if (
      target.status === 'ACTIVE' &&
      target.globalRole === 'GLOBAL_ADMIN' &&
      parsed.data.globalRole !== 'GLOBAL_ADMIN'
    ) {
      const activeAdmins = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.status, 'ACTIVE'), eq(users.globalRole, 'GLOBAL_ADMIN')));
      if (activeAdmins.length <= 1) {
        return reply
          .code(400)
          .send({ error: 'Cannot demote the last active Global Administrator' });
      }
    }

    await db
      .update(users)
      .set({ globalRole: parsed.data.globalRole, updatedAt: new Date() })
      .where(eq(users.id, userId));

    await recordAudit({
      actor: admin,
      action: 'governance.global_role_updated',
      targetType: 'user',
      targetId: userId,
      metadata: { globalRole: parsed.data.globalRole, previousGlobalRole: target.globalRole },
    });
    return { ok: true };
  });

  app.post('/api/v1/governance/users/invite', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = InviteUserSchema.safeParse(req.body);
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

  app.patch('/api/v1/governance/users/:userId/status', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const { userId } = req.params as { userId: string };
    const parsed = UpdateUserStatusSchema.safeParse(req.body);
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
      metadata: { email: target.email, previousStatus: target.status, nextStatus },
    });

    return { ok: true, status: nextStatus };
  });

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
}
