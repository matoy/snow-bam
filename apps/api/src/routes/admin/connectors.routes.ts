import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CentreonConfigSchema,
  ChangePolicyConfigSchema,
  ConnectorModeSchema,
  NotificationConfigSchema,
  OidcConfigSchema,
  ServiceNowConfigSchema,
} from '@snow-bam/shared';
import { requireGlobalAdmin } from '../../security/auth.js';
import {
  SETTING_KEYS,
  getOidcConfig,
  getRedactedAdminSettings,
  getSecret,
  setConnectorMode,
  updateCentreonConfig,
  updateChangePolicyConfig,
  updateNotificationConfig,
  updateOidcConfig,
  updateServiceNowConfig,
} from '../../services/settings.service.js';
import { invalidateHealthSummaryCache } from '../../services/diagram.service.js';
import { rescheduleBackgroundSchedulers } from '../../services/scheduler.service.js';
import { testOidcDiscovery } from '../../security/oidc.js';
import { getCentreonConnector, getSnowConnector } from '../../connectors/factory.js';
import { sendTestNotification } from '../../services/notification.service.js';
import { recordAudit } from '../../services/audit.service.js';

export const ConnectorModeBodySchema = z.object({ mode: ConnectorModeSchema });

export const ServiceNowSettingsBodySchema = z.object({
  config: ServiceNowConfigSchema,
  secrets: z
    .object({
      password: z.string().optional(),
      clientSecret: z.string().optional(),
    })
    .default({}),
});

export const CentreonSettingsBodySchema = z.object({
  config: CentreonConfigSchema,
  secrets: z
    .object({
      password: z.string().optional(),
      apiToken: z.string().optional(),
    })
    .default({}),
});

export const OidcSettingsBodySchema = z.object({
  config: OidcConfigSchema,
  secrets: z.object({ clientSecret: z.string().optional() }).default({}),
});

export const NotificationSettingsBodySchema = z.object({
  config: NotificationConfigSchema,
  secrets: z
    .object({
      smtpPassword: z.string().optional(),
      graphClientSecret: z.string().optional(),
      webhookToken: z.string().optional(),
    })
    .default({}),
});

export const TestNotificationSchema = z.object({ email: z.string().email().optional() });

export async function adminConnectorsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/admin/settings', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    return getRedactedAdminSettings();
  });

  app.put('/api/v1/admin/settings/connector-mode', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = ConnectorModeBodySchema.safeParse(req.body);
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
    const parsed = ServiceNowSettingsBodySchema.safeParse(req.body);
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
    const parsed = CentreonSettingsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid Centreon settings', issues: parsed.error.issues });
    }
    await updateCentreonConfig(parsed.data.config, parsed.data.secrets, admin.id);
    invalidateHealthSummaryCache();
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
    const parsed = OidcSettingsBodySchema.safeParse(req.body);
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
    const parsed = NotificationSettingsBodySchema.safeParse(req.body);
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
      const parsed = TestNotificationSchema.safeParse(req.body ?? {});
      const targetEmail = parsed.success && parsed.data.email ? parsed.data.email : admin.email;
      return sendTestNotification(targetEmail);
    },
  );
}
