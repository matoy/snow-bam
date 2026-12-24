import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationConfigSchema, type NotificationConfig } from '@snow-bam/shared';

const getNotificationConfigMock = vi.fn();
const getSecretMock = vi.fn();
const sendMailMock = vi.fn();
const resolveItOwnerMock = vi.fn();
const resolveStakeholdersMock = vi.fn();

const dbMock: Record<string, unknown> = {};
vi.mock('../db/client.js', () => ({
  getDb: () => dbMock,
}));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: () => ({
      sendMail: (...args: unknown[]) => sendMailMock(...args),
    }),
  },
}));

vi.mock('./settings.service.js', () => ({
  SETTING_KEYS: {
    secretSmtpPassword: 'secret.smtp.password',
    secretGraphClientSecret: 'secret.graph.client_secret',
    secretWebhookToken: 'secret.webhook.token',
  },
  getNotificationConfig: () => getNotificationConfigMock(),
  getSecret: (...args: unknown[]) => getSecretMock(...args),
}));

vi.mock('../connectors/factory.js', () => ({
  getSnowConnector: async () => ({
    resolveItOwner: (...args: unknown[]) => resolveItOwnerMock(...args),
    resolveBusinessServiceStakeholders: (...args: unknown[]) => resolveStakeholdersMock(...args),
  }),
}));

import {
  dispatchAdminAlert,
  dispatchChangeNotification,
  sendTestNotification,
} from './notification.service.js';

function baseConfig(overrides: Partial<NotificationConfig> = {}): NotificationConfig {
  return NotificationConfigSchema.parse({
    enabled: true,
    inAppEnabled: false,
    ownerLookupLevel: 'business_app',
    ownerSnowFieldBusinessApp: 'it_application_owner',
    ownerSnowFieldBusinessService: 'owned_by',
    notifySnowItOwner: true,
    notifyTeamManagers: true,
    notifyDomainManagers: true,
    notifyTeamEditors: false,
    notifyBusinessServiceStakeholders: true,
    stakeholdersSnowField: 'stakeholders',
    extraStaticRecipients: ['cab@example.com'],
    smtp: {
      enabled: false,
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      username: 'mailer',
      fromAddress: 'bam@example.com',
    },
    graphApiM365: {
      enabled: false,
      tenantId: 'tenant-1',
      clientId: 'client-1',
      senderUpn: 'noreply@example.com',
    },
    webhook: {
      enabled: false,
      url: 'https://hooks.example.com/notify',
      format: 'generic',
    },
    ...overrides,
  });
}

describe('notification.service', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    resolveItOwnerMock.mockResolvedValue({
      name: 'Owner',
      email: null,
      sourceLevel: 'none',
      sourceField: null,
    });
    resolveStakeholdersMock.mockResolvedValue(['stakeholder@example.com']);
    getSecretMock.mockResolvedValue('secret-value');
    sendMailMock.mockResolvedValue({ messageId: '1' });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('respects master switch when notifications are disabled', async () => {
    getNotificationConfigMock.mockResolvedValue(baseConfig({ enabled: false }));
    const res = await dispatchChangeNotification({
      title: 'Maint',
      body: 'Body',
      environmentId: null,
      chgNumber: 'CHG001',
      appItemId: null,
      appSysId: null,
      envSysId: null,
    });
    expect(res).toEqual({ status: 'disabled', inAppCount: 0, emailCount: 0, errors: [] });

    const testRes = await sendTestNotification('admin@example.com');
    expect(testRes.ok).toBe(false);
  });

  it('dispatches SMTP, Graph M365, and Webhook channels cleanly', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'graph-token' }),
      })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true });
    globalThis.fetch = fetchMock;

    getNotificationConfigMock.mockResolvedValue(
      baseConfig({
        smtp: {
          enabled: true,
          host: 'smtp.example.com',
          port: 587,
          secure: false,
          username: 'mailer',
          fromAddress: 'bam@example.com',
        },
        graphApiM365: {
          enabled: true,
          tenantId: 'tenant-1',
          clientId: 'client-1',
          senderUpn: 'noreply@example.com',
        },
        webhook: {
          enabled: true,
          url: 'https://hooks.example.com/notify',
          format: 'slack',
        },
      }),
    );

    const res = await dispatchChangeNotification({
      title: 'Planned Downtime',
      body: 'Window details',
      environmentId: 'env-1',
      chgNumber: 'CHG0012345',
      appItemId: null,
      appSysId: null,
      envSysId: 'bs-1',
    });
    expect(res.status).toBe('sent');
    expect(res.errors).toEqual([]);
    expect(res.emailCount).toBe(2); // stakeholder + cab
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(3); // token + sendMail + webhook

    // Test notification reports channel failures cleanly
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502 });
    const testRes = await sendTestNotification('admin@example.com');
    expect(testRes.ok).toBe(false);
    expect(testRes.errors.length).toBeGreaterThanOrEqual(1);
  });

  it('rejects invalid webhook URLs without throwing unhandled errors', async () => {
    getNotificationConfigMock.mockResolvedValue(
      baseConfig({
        webhook: { enabled: true, url: 'javascript:alert(1)', format: 'teams' },
      }),
    );
    const res = await sendTestNotification('admin@example.com');
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toMatch(/Invalid webhook URL/i);
  });
});

describe('dispatchAdminAlert', () => {
  it('notifies active global admins in-app and by enabled channels, collecting channel errors', async () => {
    const inserted: unknown[] = [];
    dbMock.select = () => ({
      from: () => ({
        where: async () => [
          { id: 'u1', email: 'admin1@example.com' },
          { id: 'u2', email: 'admin2@example.com' },
        ],
      }),
    });
    dbMock.insert = () => ({
      values: async (rows: unknown[]) => {
        inserted.push(...rows);
      },
    });
    getNotificationConfigMock.mockResolvedValue(
      NotificationConfigSchema.parse({
        enabled: true,
        smtp: { enabled: true, host: 'smtp.example.com', port: 25, secure: false },
      }),
    );
    getSecretMock.mockResolvedValue(null);
    sendMailMock.mockRejectedValueOnce(new Error('relay denied'));

    const result = await dispatchAdminAlert({ title: 'Backup failed', body: 'disk full' });

    expect(inserted).toEqual([
      expect.objectContaining({
        recipientUserId: 'u1',
        category: 'system',
        title: 'Backup failed',
      }),
      expect.objectContaining({ recipientUserId: 'u2', category: 'system' }),
    ]);
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'admin1@example.com, admin2@example.com' }),
    );
    expect(result).toEqual({ inAppCount: 2, errors: ['SMTP: relay denied'] });
  });
});
