import type { FastifyInstance } from 'fastify';
import { desc, eq, getTableColumns, sql } from 'drizzle-orm';
import { z } from 'zod';
import { UiBrandingConfigSchema } from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import { auditLogs, cmdbSyncRuns } from '../../db/schema.js';
import { requireGlobalAdmin } from '../../security/auth.js';
import {
  getCentreonConfig,
  getConnectorMode,
  getRedactedAdminSettings,
  getServiceNowConfig,
  getUiBrandingConfig,
  updateCentreonConfig,
  updateServiceNowConfig,
  updateUiBrandingConfig,
} from '../../services/settings.service.js';
import { getBuildInfo } from '../../services/version.service.js';
import {
  getSchedulerStatus,
  rescheduleBackgroundSchedulers,
} from '../../services/scheduler.service.js';
import { startFullManualSync } from '../../services/sync.service.js';
import { recordAudit } from '../../services/audit.service.js';
import { invalidateHealthSummaryCache } from '../../services/diagram.service.js';

export const SchedulerSettingsSchema = z.object({
  serviceNow: z.object({
    autoSyncEnabled: z.boolean(),
    catalogSyncIntervalMinutes: z.number().int().min(5).max(10080),
  }),
  centreon: z.object({
    autoSyncEnabled: z.boolean(),
    pollingIntervalSeconds: z.number().int().min(15).max(86400),
  }),
});

export async function adminSystemRoutes(app: FastifyInstance): Promise<void> {
  // Public read-only UI branding so Login page and App shell render configured theme & logo
  app.get('/api/v1/branding', async () => {
    return getUiBrandingConfig();
  });

  app.get('/api/v1/admin/system', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    return {
      buildInfo: getBuildInfo(),
      connectorMode: await getConnectorMode(),
      scheduler: getSchedulerStatus(),
    };
  });

  app.put('/api/v1/admin/settings/scheduler', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = SchedulerSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid scheduler settings', issues: parsed.error.issues });
    }

    const [currentSnow, currentCentreon] = await Promise.all([
      getServiceNowConfig(),
      getCentreonConfig(),
    ]);

    await Promise.all([
      updateServiceNowConfig(
        {
          ...currentSnow,
          autoSyncEnabled: parsed.data.serviceNow.autoSyncEnabled,
          catalogSyncIntervalMinutes: parsed.data.serviceNow.catalogSyncIntervalMinutes,
        },
        {},
        admin.id,
      ),
      updateCentreonConfig(
        {
          ...currentCentreon,
          autoSyncEnabled: parsed.data.centreon.autoSyncEnabled,
          pollingIntervalSeconds: parsed.data.centreon.pollingIntervalSeconds,
        },
        {},
        admin.id,
      ),
    ]);

    invalidateHealthSummaryCache();
    await rescheduleBackgroundSchedulers();
    await recordAudit({
      actor: admin,
      action: 'settings.scheduler_updated',
      targetType: 'settings',
      targetId: 'scheduler',
      metadata: parsed.data,
    });

    return {
      settings: await getRedactedAdminSettings(),
      scheduler: getSchedulerStatus(),
    };
  });

  app.post('/api/v1/admin/sync/catalog', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const query = req.query as { wait?: string };
    const wait = query.wait === 'true';
    const result = await startFullManualSync({ wait });
    await recordAudit({
      actor: admin,
      action: 'sync.catalog_triggered',
      targetType: 'cmdb',
      targetId: result.runId,
      metadata: { wait, alreadyRunning: result.alreadyRunning, status: result.run.status },
    });
    return {
      ok: true,
      runId: result.runId,
      alreadyRunning: result.alreadyRunning,
      run: result.run,
    };
  });

  app.get('/api/v1/admin/sync/latest', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const db = getDb();
    const [latest] = await db
      .select()
      .from(cmdbSyncRuns)
      .orderBy(desc(cmdbSyncRuns.startedAt))
      .limit(1);
    return { run: latest ?? null };
  });

  app.get('/api/v1/admin/sync/runs/:runId', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const { runId } = req.params as { runId: string };
    const parsedId = z.uuid().safeParse(runId);
    if (!parsedId.success) return reply.code(400).send({ error: 'Invalid sync run ID' });
    const db = getDb();
    const [run] = await db
      .select()
      .from(cmdbSyncRuns)
      .where(eq(cmdbSyncRuns.id, parsedId.data))
      .limit(1);
    if (!run) return reply.code(404).send({ error: 'Sync run not found' });
    return { run };
  });

  app.get('/api/v1/admin/sync/runs', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const db = getDb();
    return db
      .select({
        ...getTableColumns(cmdbSyncRuns),
        detailsJson: sql<unknown>`CASE
          WHEN ${cmdbSyncRuns.detailsJson} IS NULL THEN NULL
          ELSE jsonb_strip_nulls(jsonb_build_object(
            'phase', ${cmdbSyncRuns.detailsJson}->'phase',
            'percent', ${cmdbSyncRuns.detailsJson}->'percent',
            'snowAppsDone', ${cmdbSyncRuns.detailsJson}->'snowAppsDone',
            'snowAppsTotal', ${cmdbSyncRuns.detailsJson}->'snowAppsTotal',
            'snowItemsUpserted', ${cmdbSyncRuns.detailsJson}->'snowItemsUpserted',
            'centreonHostsDone', ${cmdbSyncRuns.detailsJson}->'centreonHostsDone'
          ))
        END`.as('details_json'),
      })
      .from(cmdbSyncRuns)
      .orderBy(desc(cmdbSyncRuns.startedAt))
      .limit(30);
  });

  app.get('/api/v1/admin/audit-logs', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const db = getDb();
    return db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100);
  });

  // UI Branding & Themes
  app.put('/api/v1/admin/settings/branding', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = UiBrandingConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid branding settings', issues: parsed.error.issues });
    }
    try {
      const updated = await updateUiBrandingConfig(parsed.data, admin.id);
      await recordAudit({
        actor: admin,
        action: 'settings.branding_updated',
        targetType: 'settings',
        targetId: 'ui_branding',
        metadata: {
          preset: updated.preset,
          appTitle: updated.appTitle,
          hasLogo: Boolean(updated.logoDataUrl),
        },
      });
      return updated;
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : 'Invalid branding payload' });
    }
  });
}
