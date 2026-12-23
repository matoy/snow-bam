import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, ilike, isNull, or } from 'drizzle-orm';
import { DowntimeExecuteRequestSchema, canInitiateDowntime } from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  centreonStatusCache,
  cmdbItems,
  cmdbRelations,
  downtimeExecutions,
  notifications,
} from '../db/schema.js';
import { requireAuth } from '../security/auth.js';
import {
  executeEnvironmentDowntime,
  listUpcomingResolvedChanges,
  lookupResolvedChange,
  previewEnvironmentDowntime,
} from '../services/downtime.service.js';
import { getServiceNowConfig } from '../services/settings.service.js';

export async function downtimeRoutes(app: FastifyInstance): Promise<void> {
  /**
   * Lists ALL active (non-retired) Business Service environments so ANY authenticated user
   * can initiate a CHG-backed downtime with the mandatory App Owner coordination safeguard.
   */
  app.get('/api/v1/downtimes/environments', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;

    const q = ((req.query as { q?: string }).q ?? '').trim().toLowerCase();
    const db = getDb();
    const snowCfg = await getServiceNowConfig();
    const [envs, apps, appToServiceRels] = await Promise.all([
      db
        .select()
        .from(cmdbItems)
        .where(eq(cmdbItems.kind, 'business_service'))
        .orderBy(asc(cmdbItems.name)),
      db
        .select()
        .from(cmdbItems)
        .where(eq(cmdbItems.kind, 'business_app'))
        .orderBy(asc(cmdbItems.name)),
      db
        .select({ parentSysId: cmdbRelations.parentSysId, childSysId: cmdbRelations.childSysId })
        .from(cmdbRelations)
        .where(eq(cmdbRelations.relationType, snowCfg.relations.appToService)),
    ]);

    const activeEnvs = envs.filter((e) => e.operationalStatus?.trim().toLowerCase() !== 'retired');
    const activeEnvSysIdSet = new Set(activeEnvs.map((e) => e.sysId));
    const appBySysId = new Map(
      apps
        .filter((a) => a.operationalStatus?.trim().toLowerCase() !== 'retired')
        .map((a) => [a.sysId, a]),
    );
    const parentAppByEnvSysId = new Map<string, (typeof apps)[number]>();
    for (const rel of appToServiceRels) {
      if (activeEnvSysIdSet.has(rel.childSysId)) {
        const parentApp = appBySysId.get(rel.parentSysId);
        if (parentApp && !parentAppByEnvSysId.has(rel.childSysId)) {
          parentAppByEnvSysId.set(rel.childSysId, parentApp);
        }
      }
    }

    const results = [];
    for (const env of activeEnvs) {
      const parentApp = parentAppByEnvSysId.get(env.sysId) ?? null;
      const hay = `${env.name} ${parentApp?.name ?? ''} ${env.environmentName ?? ''}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      results.push({
        id: env.id,
        sysId: env.sysId,
        name: env.name,
        targetKind: 'business_service' as const,
        environmentType: env.environmentName,
        businessAppId: parentApp?.id ?? null,
        businessAppName: parentApp?.name ?? null,
        ownedBy: env.ownedBy ?? parentApp?.ownedBy ?? null,
        supportGroup: env.supportGroup ?? parentApp?.supportGroup ?? null,
      });
    }

    return results;
  });

  /**
   * Searches strictly Centreon-monitored hosts from centreon_status_cache for manual downtime targeting.
   */
  app.get('/api/v1/downtimes/centreon-hosts', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const query = req.query as { q?: string; limit?: string };
    const q = (query.q ?? '').trim();
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));

    const db = getDb();
    const pattern = `%${q}%`;
    const rows = q
      ? await db
          .select()
          .from(centreonStatusCache)
          .where(
            or(
              ilike(centreonStatusCache.hostName, pattern),
              ilike(centreonStatusCache.hostAlias, pattern),
              ilike(centreonStatusCache.hostAddress, pattern),
            ),
          )
          .orderBy(asc(centreonStatusCache.hostName))
          .limit(limit)
      : await db
          .select()
          .from(centreonStatusCache)
          .orderBy(asc(centreonStatusCache.hostName))
          .limit(limit);

    return rows.map((h) => ({
      hostId: h.hostId,
      hostName: h.hostName,
      hostAlias: h.hostAlias,
      hostAddress: h.hostAddress,
      hostStatus: h.hostStatus,
      inDowntime: h.inDowntime,
      serviceCount: Array.isArray(h.servicesJson) ? h.servicesJson.length : 0,
    }));
  });

  app.get('/api/v1/downtimes/changes/upcoming', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    return listUpcomingResolvedChanges();
  });

  app.get('/api/v1/downtimes/chg/:number', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { number } = req.params as { number: string };
    const chg = await lookupResolvedChange(number);
    if (!chg) {
      return reply.code(404).send({ error: `Change request ${number} not found in ServiceNow` });
    }
    return chg;
  });

  app.get('/api/v1/downtimes/environments/:envId/preview', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    if (!canInitiateDowntime(user)) {
      return reply.code(403).send({ error: 'Not authorized to initiate downtime' });
    }
    const { envId } = req.params as { envId: string };
    const preview = await previewEnvironmentDowntime(envId, user);
    if (!preview) return reply.code(404).send({ error: 'Environment not found' });
    return preview;
  });

  app.post(
    '/api/v1/downtimes/execute',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const user = requireAuth(req, reply);
      if (!user) return;
      if (!canInitiateDowntime(user)) {
        return reply.code(403).send({ error: 'Not authorized to schedule downtime' });
      }

      const parsed = DowntimeExecuteRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Invalid downtime request', issues: parsed.error.issues });
      }

      try {
        return await executeEnvironmentDowntime(parsed.data, user);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : 'Failed to schedule downtime',
        });
      }
    },
  );

  app.get('/api/v1/downtimes/history', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const db = getDb();
    const rows = await db
      .select({
        id: downtimeExecutions.id,
        environmentId: downtimeExecutions.environmentItemId,
        environmentName: cmdbItems.name,
        actorEmail: downtimeExecutions.actorEmail,
        mode: downtimeExecutions.mode,
        chgNumber: downtimeExecutions.chgNumber,
        startTime: downtimeExecutions.startTime,
        endTime: downtimeExecutions.endTime,
        comment: downtimeExecutions.comment,
        safeguardRequired: downtimeExecutions.safeguardRequired,
        safeguardConfirmed: downtimeExecutions.safeguardConfirmed,
        resolvedItOwnerEmail: downtimeExecutions.resolvedItOwnerEmail,
        notificationStatus: downtimeExecutions.notificationStatus,
        status: downtimeExecutions.status,
        createdAt: downtimeExecutions.createdAt,
      })
      .from(downtimeExecutions)
      .leftJoin(cmdbItems, eq(cmdbItems.id, downtimeExecutions.environmentItemId))
      .orderBy(desc(downtimeExecutions.createdAt))
      .limit(50);

    return rows.map((r) => ({
      ...r,
      environmentName: r.environmentName ?? 'Manual Centreon hosts',
    }));
  });

  // In-App Notifications
  app.get('/api/v1/notifications', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const db = getDb();
    const items = await db
      .select()
      .from(notifications)
      .where(eq(notifications.recipientUserId, user.id))
      .orderBy(desc(notifications.createdAt))
      .limit(50);

    const unreadCount = items.filter((i) => !i.readAt).length;
    return {
      unreadCount,
      items: items.map((i) => ({
        id: i.id,
        title: i.title,
        body: i.body,
        category: i.category,
        environmentId: i.environmentId,
        chgNumber: i.chgNumber,
        readAt: i.readAt?.toISOString() ?? null,
        createdAt: i.createdAt.toISOString(),
      })),
    };
  });

  app.post('/api/v1/notifications/:id/read', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const db = getDb();
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.id, id), eq(notifications.recipientUserId, user.id)));
    return { ok: true };
  });

  app.post('/api/v1/notifications/read-all', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const db = getDb();
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.recipientUserId, user.id), isNull(notifications.readAt)));
    return { ok: true };
  });
}
