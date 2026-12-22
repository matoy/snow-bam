import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  CentreonConfigSchema,
  ChangePolicyConfigSchema,
  ConnectorModeSchema,
  DbSnapshotConfigSchema,
  NotificationConfigSchema,
  OidcConfigSchema,
  ServiceNowConfigSchema,
  UiBrandingConfigSchema,
} from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import { auditLogs, cmdbSyncRuns } from '../db/schema.js';
import { requireGlobalAdmin } from '../security/auth.js';
import {
  SETTING_KEYS,
  getCentreonConfig,
  getConnectorMode,
  getOidcConfig,
  getRedactedAdminSettings,
  getSecret,
  getServiceNowConfig,
  getUiBrandingConfig,
  setConnectorMode,
  updateCentreonConfig,
  updateChangePolicyConfig,
  updateDbSnapshotConfig,
  updateNotificationConfig,
  updateOidcConfig,
  updateServiceNowConfig,
  updateUiBrandingConfig,
} from '../services/settings.service.js';
import {
  createDatabaseSnapshot,
  deleteDatabaseSnapshot,
  exportDatabaseBackupGzip,
  getDatabaseSnapshotGzipBuffer,
  getDatabaseSnapshotPayload,
  importDatabaseBackup,
  listDatabaseSnapshots,
  parseDatabaseBackupInput,
} from '../services/backup.service.js';
import { invalidateHealthSummaryCache } from '../services/diagram.service.js';
import { getBuildInfo } from '../services/version.service.js';
import {
  getSchedulerStatus,
  rescheduleBackgroundSchedulers,
} from '../services/scheduler.service.js';
import { testOidcDiscovery } from '../security/oidc.js';
import { getCentreonConnector, getSnowConnector } from '../connectors/factory.js';
import { startFullManualSync } from '../services/sync.service.js';
import { sendTestNotification } from '../services/notification.service.js';
import { recordAudit } from '../services/audit.service.js';

export async function adminRoutes(app: FastifyInstance): Promise<void> {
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
    const parsed = z
      .object({
        serviceNow: z.object({
          autoSyncEnabled: z.boolean(),
          catalogSyncIntervalMinutes: z.number().int().min(5).max(10080),
        }),
        centreon: z.object({
          autoSyncEnabled: z.boolean(),
          pollingIntervalSeconds: z.number().int().min(15).max(86400),
        }),
      })
      .safeParse(req.body);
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

  app.get('/api/v1/admin/settings', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    return getRedactedAdminSettings();
  });

  app.put('/api/v1/admin/settings/connector-mode', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = z.object({ mode: ConnectorModeSchema }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid connector mode' });
    await setConnectorMode(parsed.data.mode, admin.id);
    await rescheduleBackgroundSchedulers();
    await recordAudit({
      actor: admin,
      action: 'settings.connector_mode_updated',
      targetType: 'settings',
      targetId: 'connector_mode',
      metadata: { mode: parsed.data.mode },
    });
    return getRedactedAdminSettings();
  });

  app.put('/api/v1/admin/settings/servicenow', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = z
      .object({
        config: ServiceNowConfigSchema,
        secrets: z
          .object({
            password: z.string().optional(),
            clientSecret: z.string().optional(),
          })
          .default({}),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid ServiceNow settings', issues: parsed.error.issues });
    }
    await updateServiceNowConfig(parsed.data.config, parsed.data.secrets, admin.id);
    invalidateHealthSummaryCache();
    await rescheduleBackgroundSchedulers();
    await recordAudit({
      actor: admin,
      action: 'settings.servicenow_updated',
      targetType: 'settings',
      targetId: 'servicenow',
    });
    return getRedactedAdminSettings();
  });

  app.put('/api/v1/admin/settings/centreon', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = z
      .object({
        config: CentreonConfigSchema,
        secrets: z
          .object({
            password: z.string().optional(),
            apiToken: z.string().optional(),
          })
          .default({}),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid Centreon settings', issues: parsed.error.issues });
    }
    await updateCentreonConfig(parsed.data.config, parsed.data.secrets, admin.id);
    await rescheduleBackgroundSchedulers();
    await recordAudit({
      actor: admin,
      action: 'settings.centreon_updated',
      targetType: 'settings',
      targetId: 'centreon',
    });
    return getRedactedAdminSettings();
  });

  app.put('/api/v1/admin/settings/oidc', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = z
      .object({
        config: OidcConfigSchema,
        secrets: z.object({ clientSecret: z.string().optional() }).default({}),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid OIDC settings', issues: parsed.error.issues });
    }
    try {
      await updateOidcConfig(parsed.data.config, parsed.data.secrets, admin.id);
    } catch (err) {
      return reply
        .code(409)
        .send({ error: err instanceof Error ? err.message : 'OIDC update rejected' });
    }
    await recordAudit({
      actor: admin,
      action: 'settings.oidc_updated',
      targetType: 'settings',
      targetId: 'oidc',
    });
    return getRedactedAdminSettings();
  });

  app.put('/api/v1/admin/settings/notifications', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = z
      .object({
        config: NotificationConfigSchema,
        secrets: z
          .object({
            smtpPassword: z.string().optional(),
            graphClientSecret: z.string().optional(),
            webhookToken: z.string().optional(),
          })
          .default({}),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid notification settings', issues: parsed.error.issues });
    }
    await updateNotificationConfig(parsed.data.config, parsed.data.secrets, admin.id);
    await recordAudit({
      actor: admin,
      action: 'settings.notifications_updated',
      targetType: 'settings',
      targetId: 'notifications',
      metadata: {
        enabled: parsed.data.config.enabled,
        ownerLookupLevel: parsed.data.config.ownerLookupLevel,
        ownerSnowField: parsed.data.config.ownerSnowField,
        ownerSnowFieldBusinessApp: parsed.data.config.ownerSnowFieldBusinessApp,
        ownerSnowFieldBusinessService: parsed.data.config.ownerSnowFieldBusinessService,
        notifyTeamEditors: parsed.data.config.notifyTeamEditors,
      },
    });
    return getRedactedAdminSettings();
  });

  app.put('/api/v1/admin/settings/change-policy', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = ChangePolicyConfigSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid change policy' });
    await updateChangePolicyConfig(parsed.data, admin.id);
    await recordAudit({
      actor: admin,
      action: 'settings.change_policy_updated',
      targetType: 'settings',
      targetId: 'change_policy',
      metadata: parsed.data,
    });
    return getRedactedAdminSettings();
  });

  app.post(
    '/api/v1/admin/test/servicenow',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const admin = requireGlobalAdmin(req, reply);
      if (!admin) return;
      try {
        const snow = await getSnowConnector();
        return await snow.testConnection();
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : 'Test failed' };
      }
    },
  );

  app.post(
    '/api/v1/admin/test/centreon',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const admin = requireGlobalAdmin(req, reply);
      if (!admin) return;
      try {
        const centreon = await getCentreonConnector();
        return await centreon.testConnection();
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : 'Test failed' };
      }
    },
  );

  app.post(
    '/api/v1/admin/test/oidc',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const admin = requireGlobalAdmin(req, reply);
      if (!admin) return;
      const cfg = await getOidcConfig();
      const secret = await getSecret(SETTING_KEYS.secretOidcClientSecret);
      return testOidcDiscovery(cfg, secret);
    },
  );

  app.post(
    '/api/v1/admin/test/notification',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const admin = requireGlobalAdmin(req, reply);
      if (!admin) return;
      const parsed = z.object({ email: z.string().email().optional() }).safeParse(req.body ?? {});
      const targetEmail = parsed.success && parsed.data.email ? parsed.data.email : admin.email;
      return sendTestNotification(targetEmail);
    },
  );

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
    const parsedId = z.string().uuid().safeParse(runId);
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
    return db.select().from(cmdbSyncRuns).orderBy(desc(cmdbSyncRuns.startedAt)).limit(30);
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

  // Database Snapshot Settings
  app.put('/api/v1/admin/settings/db-snapshots', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = DbSnapshotConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid snapshot settings', issues: parsed.error.issues });
    }
    const updated = await updateDbSnapshotConfig(parsed.data, admin.id);
    await rescheduleBackgroundSchedulers();
    await recordAudit({
      actor: admin,
      action: 'settings.db_snapshots_updated',
      targetType: 'settings',
      targetId: 'db_snapshots',
      metadata: updated,
    });
    return { dbSnapshots: updated, scheduler: getSchedulerStatus() };
  });

  // Database Export / Import & Stored Snapshots
  app.get('/api/v1/admin/db/export', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const includeSecrets = (req.query as { includeSecrets?: string }).includeSecrets === 'true';
    const { buffer, rowCounts } = await exportDatabaseBackupGzip(includeSecrets);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    await recordAudit({
      actor: admin,
      action: 'db.exported',
      targetType: 'database',
      metadata: { includeSecrets, rowCounts, compressedBytes: buffer.length },
    });
    return reply
      .header('Content-Type', 'application/gzip')
      .header('Content-Disposition', `attachment; filename="snow-bam-backup-${stamp}.json.gz"`)
      .send(buffer);
  });

  app.post(
    '/api/v1/admin/db/import',
    {
      bodyLimit: 50 * 1024 * 1024,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const admin = requireGlobalAdmin(req, reply);
      if (!admin) return;
      try {
        const parsedBody = await parseDatabaseBackupInput(req.body);
        const result = await importDatabaseBackup(parsedBody, admin);
        await recordAudit({
          actor: admin,
          action: 'db.imported',
          targetType: 'database',
          metadata: result,
        });
        return { ok: true, ...result };
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : 'Database import failed' });
      }
    },
  );

  app.get('/api/v1/admin/db/snapshots', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    return listDatabaseSnapshots();
  });

  app.post('/api/v1/admin/db/snapshots', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = z
      .object({
        label: z.string().max(120).optional(),
        includeSecrets: z.boolean().optional(),
      })
      .safeParse(req.body ?? {});
    const snap = await createDatabaseSnapshot({
      label: parsed.success ? parsed.data.label : undefined,
      trigger: 'manual',
      includeSecrets: parsed.success ? parsed.data.includeSecrets : undefined,
      actorEmail: admin.email,
    });
    await recordAudit({
      actor: admin,
      action: 'db.snapshot_created',
      targetType: 'db_snapshot',
      targetId: snap.id,
      metadata: {
        label: snap.label,
        includeSecrets: snap.includeSecrets,
        sizeBytes: snap.sizeBytes,
      },
    });
    return reply.code(201).send(snap);
  });

  app.get('/api/v1/admin/db/snapshots/:id/download', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const { id } = req.params as { id: string };
    const parsedId = z.string().uuid().safeParse(id);
    if (!parsedId.success) return reply.code(400).send({ error: 'Invalid snapshot ID' });
    const data = await getDatabaseSnapshotGzipBuffer(parsedId.data);
    if (!data) return reply.code(404).send({ error: 'Snapshot not found' });
    return reply
      .header('Content-Type', 'application/gzip')
      .header(
        'Content-Disposition',
        `attachment; filename="snow-bam-snapshot-${parsedId.data.slice(0, 8)}.json.gz"`,
      )
      .send(data.buffer);
  });

  app.post('/api/v1/admin/db/snapshots/:id/restore', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const { id } = req.params as { id: string };
    const parsedId = z.string().uuid().safeParse(id);
    if (!parsedId.success) return reply.code(400).send({ error: 'Invalid snapshot ID' });
    try {
      const data = await getDatabaseSnapshotPayload(parsedId.data);
      if (!data) return reply.code(404).send({ error: 'Snapshot not found' });
      const result = await importDatabaseBackup(data.backup, admin);
      await recordAudit({
        actor: admin,
        action: 'db.snapshot_restored',
        targetType: 'db_snapshot',
        targetId: parsedId.data,
        metadata: { label: data.label, ...result },
      });
      return { ok: true, ...result };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : 'Snapshot restore failed' });
    }
  });

  app.delete('/api/v1/admin/db/snapshots/:id', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const { id } = req.params as { id: string };
    const parsedId = z.string().uuid().safeParse(id);
    if (!parsedId.success) return reply.code(400).send({ error: 'Invalid snapshot ID' });
    const ok = await deleteDatabaseSnapshot(parsedId.data);
    if (!ok) return reply.code(404).send({ error: 'Snapshot not found' });
    await recordAudit({
      actor: admin,
      action: 'db.snapshot_deleted',
      targetType: 'db_snapshot',
      targetId: parsedId.data,
    });
    return { ok: true };
  });
}
