import nodemailer from 'nodemailer';
import { and, eq, inArray } from 'drizzle-orm';
import { resolveNotificationOwnerFields, type NotificationConfig } from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  domainApplications,
  domainMemberships,
  notifications,
  teamApplications,
  teamMemberships,
  teams,
  users,
} from '../db/schema.js';
import { SETTING_KEYS, getNotificationConfig, getSecret } from './settings.service.js';
import { getSnowConnector } from '../connectors/factory.js';
import type { ResolvedOwner } from '../connectors/servicenow/types.js';
import { sanitizeExternalUrl } from '../security/url.js';

export interface NotificationRecipientsSummary {
  config: NotificationConfig;
  resolvedOwner: ResolvedOwner;
  stakeholdersEmails: string[];
  emails: string[];
  userIds: string[];
  teamManagers: Array<{ email: string; displayName: string }>;
}

export async function resolveChangeNotificationRecipients(params: {
  appItemId: string | null;
  appSysId: string | null;
  envSysId: string | null;
  includeStakeholders?: boolean;
}): Promise<NotificationRecipientsSummary> {
  const db = getDb();
  const config = await getNotificationConfig();
  const snow = await getSnowConnector();

  const [resolvedOwner, stakeholdersEmails] = await Promise.all([
    snow.resolveItOwner(
      params.appSysId,
      params.envSysId,
      config.ownerLookupLevel,
      resolveNotificationOwnerFields(config),
    ),
    config.notifyBusinessServiceStakeholders && params.envSysId
      ? snow.resolveBusinessServiceStakeholders(
          params.envSysId,
          config.stakeholdersSnowField || 'stakeholders',
        )
      : Promise.resolve([]),
  ]);

  const teamManagers: Array<{ email: string; displayName: string }> = [];
  const emailSet = new Set<string>();
  const userIdSet = new Set<string>();

  if (params.appItemId) {
    // Load teams assigned to this app
    const appTeams = await db
      .select({ teamId: teamApplications.teamId, domainId: teams.domainId })
      .from(teamApplications)
      .innerJoin(teams, eq(teams.id, teamApplications.teamId))
      .where(eq(teamApplications.appItemId, params.appItemId));

    const teamIds = appTeams.map((t) => t.teamId);

    // Load direct + team domain IDs
    const directDomains = await db
      .select({ domainId: domainApplications.domainId })
      .from(domainApplications)
      .where(eq(domainApplications.appItemId, params.appItemId));
    const domainIds = Array.from(
      new Set([...directDomains.map((d) => d.domainId), ...appTeams.map((t) => t.domainId)]),
    );

    if (teamIds.length > 0) {
      const tmRows = await db
        .select({
          userId: users.id,
          email: users.email,
          displayName: users.displayName,
          role: teamMemberships.role,
        })
        .from(teamMemberships)
        .innerJoin(users, eq(users.id, teamMemberships.userId))
        .where(inArray(teamMemberships.teamId, teamIds));

      for (const m of tmRows) {
        if (m.role === 'TEAM_MANAGER') {
          if (!teamManagers.some((x) => x.email === m.email)) {
            teamManagers.push({ email: m.email, displayName: m.displayName });
          }
          if (config.notifyTeamManagers) {
            emailSet.add(m.email.toLowerCase());
            userIdSet.add(m.userId);
          }
        }
        if (m.role === 'TEAM_EDITOR' && config.notifyTeamEditors) {
          emailSet.add(m.email.toLowerCase());
          userIdSet.add(m.userId);
        }
      }
    }

    if (config.notifyDomainManagers && domainIds.length > 0) {
      const dmRows = await db
        .select({ userId: users.id, email: users.email })
        .from(domainMemberships)
        .innerJoin(users, eq(users.id, domainMemberships.userId))
        .where(
          and(
            inArray(domainMemberships.domainId, domainIds),
            eq(domainMemberships.role, 'DOMAIN_MANAGER'),
          ),
        );
      for (const dm of dmRows) {
        emailSet.add(dm.email.toLowerCase());
        userIdSet.add(dm.userId);
      }
    }
  }

  if (config.notifySnowItOwner && resolvedOwner.email) {
    const ownerEmail = resolvedOwner.email.toLowerCase();
    emailSet.add(ownerEmail);
    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, ownerEmail))
      .limit(1);
    if (existingUser) userIdSet.add(existingUser.id);
  }

  if (config.notifyBusinessServiceStakeholders && (params.includeStakeholders ?? true)) {
    for (const email of stakeholdersEmails) {
      const normalized = email.trim().toLowerCase();
      if (normalized) emailSet.add(normalized);
    }
  }

  for (const extra of config.extraStaticRecipients) {
    const e = extra.trim().toLowerCase();
    if (e) emailSet.add(e);
  }

  return {
    config,
    resolvedOwner,
    stakeholdersEmails,
    emails: Array.from(emailSet),
    userIds: Array.from(userIdSet),
    teamManagers,
  };
}

async function sendSmtpEmail(
  config: NotificationConfig,
  recipients: string[],
  subject: string,
  body: string,
): Promise<void> {
  if (!config.smtp.enabled || !config.smtp.host || recipients.length === 0) return;
  const password = await getSecret(SETTING_KEYS.secretSmtpPassword);
  const transporter = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.username ? { user: config.smtp.username, pass: password ?? '' } : undefined,
  });
  await transporter.sendMail({
    from: config.smtp.fromAddress || 'noreply@snow-bam.local',
    to: recipients.join(', '),
    subject,
    text: body,
  });
}

async function sendGraphM365Email(
  config: NotificationConfig,
  recipients: string[],
  subject: string,
  body: string,
): Promise<void> {
  const g = config.graphApiM365;
  if (!g.enabled || !g.tenantId || !g.clientId || !g.senderUpn || recipients.length === 0) return;
  const clientSecret = await getSecret(SETTING_KEYS.secretGraphClientSecret);
  if (!clientSecret) throw new Error('Microsoft Graph API client secret is missing');

  const tokenResp = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(g.tenantId)}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: g.clientId,
        client_secret: clientSecret,
        scope: 'https://graph.microsoft.com/.default',
      }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!tokenResp.ok) {
    throw new Error(`Microsoft Graph token request failed: HTTP ${tokenResp.status}`);
  }
  const tokenJson = (await tokenResp.json()) as { access_token: string };

  const mailResp = await fetch(
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(g.senderUpn)}/sendMail`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          subject,
          body: { contentType: 'Text', content: body },
          toRecipients: recipients.map((address) => ({ emailAddress: { address } })),
        },
        saveToSentItems: false,
      }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!mailResp.ok) {
    throw new Error(`Microsoft Graph sendMail failed: HTTP ${mailResp.status}`);
  }
}

async function sendWebhookNotification(
  config: NotificationConfig,
  title: string,
  body: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  if (!config.webhook.enabled || !config.webhook.url) return;
  const safeUrl = sanitizeExternalUrl(config.webhook.url);
  if (!safeUrl) throw new Error('Invalid webhook URL');
  const token = await getSecret(SETTING_KEYS.secretWebhookToken);

  const payload =
    config.webhook.format === 'slack'
      ? { text: `*${title}*\n${body}` }
      : config.webhook.format === 'teams'
        ? {
            '@type': 'MessageCard',
            summary: title,
            title,
            text: body,
          }
        : { title, body, ...metadata };

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch(safeUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    throw new Error(`Webhook notification failed: HTTP ${resp.status}`);
  }
}

export async function dispatchAdminAlert(params: {
  title: string;
  body: string;
  metadata?: Record<string, unknown>;
}): Promise<{ inAppCount: number; errors: string[] }> {
  const db = getDb();
  const [config, admins] = await Promise.all([
    getNotificationConfig(),
    db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(eq(users.globalRole, 'GLOBAL_ADMIN'), eq(users.status, 'ACTIVE'))),
  ]);

  // Operational alerts always reach administrators in-app, even when change notifications are off.
  if (admins.length > 0) {
    await db.insert(notifications).values(
      admins.map((admin) => ({
        recipientUserId: admin.id,
        title: params.title,
        body: params.body,
        category: 'system',
      })),
    );
  }

  const errors: string[] = [];
  if (config.enabled) {
    const emails = admins.map((a) => a.email);
    const channels: Array<[string, () => Promise<void>]> = [
      ['SMTP', () => sendSmtpEmail(config, emails, params.title, params.body)],
      ['Graph M365', () => sendGraphM365Email(config, emails, params.title, params.body)],
      [
        'Webhook',
        () => sendWebhookNotification(config, params.title, params.body, params.metadata ?? {}),
      ],
    ];
    for (const [name, send] of channels) {
      try {
        await send();
      } catch (err) {
        errors.push(`${name}: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }
  }
  return { inAppCount: admins.length, errors };
}

export async function dispatchChangeNotification(params: {
  title: string;
  body: string;
  environmentId: string | null;
  chgNumber: string | null;
  appItemId: string | null;
  appSysId: string | null;
  envSysId: string | null;
  includeStakeholders?: boolean;
  fallbackActorUserId?: string;
}): Promise<{ status: string; inAppCount: number; emailCount: number; errors: string[] }> {
  const summary = await resolveChangeNotificationRecipients({
    appItemId: params.appItemId,
    appSysId: params.appSysId,
    envSysId: params.envSysId,
    includeStakeholders: params.includeStakeholders,
  });

  if (!summary.config.enabled) {
    return { status: 'disabled', inAppCount: 0, emailCount: 0, errors: [] };
  }

  const errors: string[] = [];
  let inAppCount = 0;

  if (summary.config.inAppEnabled) {
    const db = getDb();
    const targets =
      summary.userIds.length > 0
        ? summary.userIds
        : params.fallbackActorUserId
          ? [params.fallbackActorUserId]
          : [];
    for (const userId of targets) {
      await db.insert(notifications).values({
        recipientUserId: userId,
        title: params.title,
        body: params.body,
        category: 'downtime',
        environmentId: params.environmentId,
        chgNumber: params.chgNumber,
      });
      inAppCount += 1;
    }
  }

  if (summary.config.smtp.enabled) {
    try {
      await sendSmtpEmail(summary.config, summary.emails, params.title, params.body);
    } catch (err) {
      errors.push(`SMTP: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  if (summary.config.graphApiM365.enabled) {
    try {
      await sendGraphM365Email(summary.config, summary.emails, params.title, params.body);
    } catch (err) {
      errors.push(`Graph M365: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  if (summary.config.webhook.enabled) {
    try {
      await sendWebhookNotification(summary.config, params.title, params.body, {
        environmentId: params.environmentId,
        chgNumber: params.chgNumber,
        recipients: summary.emails,
      });
    } catch (err) {
      errors.push(`Webhook: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  const status = errors.length === 0 ? 'sent' : inAppCount > 0 ? 'partial' : 'failed';
  return { status, inAppCount, emailCount: summary.emails.length, errors };
}

export async function sendTestNotification(targetEmail: string): Promise<{
  ok: boolean;
  message: string;
  errors: string[];
}> {
  const config = await getNotificationConfig();
  if (!config.enabled) {
    return { ok: false, message: 'Notifications are currently disabled globally.', errors: [] };
  }
  const subject = '[Snow-BAM] Test Notification';
  const body = `This is a test notification generated by Snow-BAM at ${new Date().toISOString()}.`;
  const errors: string[] = [];

  if (config.smtp.enabled) {
    try {
      await sendSmtpEmail(config, [targetEmail], subject, body);
    } catch (err) {
      errors.push(`SMTP: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }
  if (config.graphApiM365.enabled) {
    try {
      await sendGraphM365Email(config, [targetEmail], subject, body);
    } catch (err) {
      errors.push(`Graph M365: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }
  if (config.webhook.enabled) {
    try {
      await sendWebhookNotification(config, subject, body, { test: true });
    } catch (err) {
      errors.push(`Webhook: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  return {
    ok: errors.length === 0,
    message:
      errors.length === 0
        ? 'Test notification completed cleanly.'
        : 'Some notification channels returned errors.',
    errors,
  };
}
