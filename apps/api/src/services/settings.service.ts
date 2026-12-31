import { and, eq, isNotNull, like } from 'drizzle-orm';
import {
  CentreonConfigSchema,
  ChangePolicyConfigSchema,
  ConnectorModeSchema,
  DbSnapshotConfigSchema,
  LEGACY_CENTREON_DEEP_LINK_TEMPLATE,
  MASK_PLACEHOLDER,
  NotificationConfigSchema,
  OidcConfigSchema,
  ServiceNowConfigSchema,
  UiBrandingConfigSchema,
  formatMaskedSecretPreview,
  isMaskedOrEmpty,
  resolveEffectiveCmdbSchema,
  resolveNotificationOwnerFields,
  syncLegacyTablesFromSchema,
  type CentreonConfig,
  type ChangePolicyConfig,
  type ConnectorMode,
  type DbSnapshotConfig,
  type MaskedSecret,
  type NotificationConfig,
  type OidcConfig,
  type ServiceNowConfig,
  type UiBrandingConfig,
} from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import { appSettings, users } from '../db/schema.js';
import {
  decryptSecretWithKeyring,
  encryptSecretWithKeyring,
  parseKeyring,
  type EncryptionKeyring,
} from '../security/crypto.js';
import { getEnv } from '../config.js';
import { getOidcRedirectUri } from '../security/oidc.js';

export const SETTING_KEYS = {
  connectorMode: 'connector_mode',
  serviceNow: 'servicenow',
  centreon: 'centreon',
  oidc: 'oidc',
  notifications: 'notifications',
  changePolicy: 'change_policy',
  uiBranding: 'ui_branding',
  dbSnapshots: 'db_snapshots',
  // Encrypted secrets stored as separate keys for strict write-only isolation
  secretSnowPassword: 'secret.servicenow.password',
  secretSnowClientSecret: 'secret.servicenow.client_secret',
  secretCentreonPassword: 'secret.centreon.password',
  secretCentreonApiToken: 'secret.centreon.api_token',
  secretOidcClientSecret: 'secret.oidc.client_secret',
  secretSmtpPassword: 'secret.notifications.smtp_password',
  secretGraphClientSecret: 'secret.notifications.graph_client_secret',
  secretWebhookToken: 'secret.notifications.webhook_token',
} as const;

async function readSettingRow(key: string) {
  const db = getDb();
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, key)).limit(1);
  return row ?? null;
}

async function writeConfigRow(
  key: string,
  valueJson: unknown,
  actorUserId?: string,
): Promise<void> {
  const db = getDb();
  await db
    .insert(appSettings)
    .values({
      key,
      valueJson: valueJson,
      updatedBy: actorUserId ?? null,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson: valueJson,
        updatedBy: actorUserId ?? null,
        updatedAt: new Date(),
      },
    });
}

function getActiveKeyring(): EncryptionKeyring {
  const env = getEnv();
  return parseKeyring(
    env.APP_ENCRYPTION_KEY,
    env.APP_ENCRYPTION_PREVIOUS_KEYS,
    env.APP_ENCRYPTION_KEY_ID,
  );
}

export async function setSecret(
  key: string,
  plaintext: string | undefined | null,
  actorUserId?: string,
): Promise<void> {
  if (isMaskedOrEmpty(plaintext)) return; // Preserve existing secret when omitted or masked
  const blob = encryptSecretWithKeyring(plaintext!.trim(), getActiveKeyring());
  const db = getDb();
  await db
    .insert(appSettings)
    .values({
      key,
      valueJson: {},
      secretCiphertext: blob.ciphertext,
      secretIv: blob.iv,
      secretTag: blob.tag,
      secretKeyId: blob.kid,
      updatedBy: actorUserId ?? null,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        secretCiphertext: blob.ciphertext,
        secretIv: blob.iv,
        secretTag: blob.tag,
        secretKeyId: blob.kid,
        updatedBy: actorUserId ?? null,
        updatedAt: new Date(),
      },
    });
}

export async function clearSecret(key: string): Promise<void> {
  const db = getDb();
  await db.delete(appSettings).where(eq(appSettings.key, key));
}

export async function getSecret(key: string): Promise<string | null> {
  const row = await readSettingRow(key);
  if (!row || !row.secretCiphertext || !row.secretIv || !row.secretTag) return null;
  return decryptSecretWithKeyring(
    {
      ciphertext: row.secretCiphertext,
      iv: row.secretIv,
      tag: row.secretTag,
      kid: row.secretKeyId ?? undefined,
    },
    getActiveKeyring(),
  ).plaintext;
}

export async function getMaskedSecret(key: string): Promise<MaskedSecret> {
  const row = await readSettingRow(key);
  const hasValue = Boolean(row?.secretCiphertext && row?.secretIv && row?.secretTag);
  if (!hasValue) {
    return { hasValue: false, masked: null };
  }
  try {
    const plaintext = decryptSecretWithKeyring(
      {
        ciphertext: row!.secretCiphertext!,
        iv: row!.secretIv!,
        tag: row!.secretTag!,
        kid: row!.secretKeyId ?? undefined,
      },
      getActiveKeyring(),
    ).plaintext;
    return {
      hasValue: true,
      masked: formatMaskedSecretPreview(plaintext) ?? MASK_PLACEHOLDER,
    };
  } catch {
    return { hasValue: true, masked: MASK_PLACEHOLDER };
  }
}

/**
 * Re-encrypts all stored `secret.%` rows to the active primary encryption key (`APP_ENCRYPTION_KEY_ID`).
 */
export async function reencryptAllSecrets(): Promise<{
  total: number;
  reencrypted: number;
  alreadyCurrent: number;
}> {
  const db = getDb();
  const keyring = getActiveKeyring();
  const rows = await db
    .select()
    .from(appSettings)
    .where(and(like(appSettings.key, 'secret.%'), isNotNull(appSettings.secretCiphertext)));

  let total = 0;
  let reencrypted = 0;
  let alreadyCurrent = 0;
  for (const row of rows) {
    if (!row.secretCiphertext || !row.secretIv || !row.secretTag) continue;
    total += 1;
    const decrypted = decryptSecretWithKeyring(
      {
        ciphertext: row.secretCiphertext,
        iv: row.secretIv,
        tag: row.secretTag,
        kid: row.secretKeyId ?? undefined,
      },
      keyring,
    );
    if (!decrypted.needsReencrypt) {
      alreadyCurrent += 1;
      continue;
    }
    const blob = encryptSecretWithKeyring(decrypted.plaintext, keyring);
    await db
      .update(appSettings)
      .set({
        secretCiphertext: blob.ciphertext,
        secretIv: blob.iv,
        secretTag: blob.tag,
        secretKeyId: blob.kid,
        updatedAt: new Date(),
      })
      .where(eq(appSettings.key, row.key));
    reencrypted += 1;
  }

  return { total, reencrypted, alreadyCurrent };
}

export async function getConnectorMode(): Promise<ConnectorMode> {
  const row = await readSettingRow(SETTING_KEYS.connectorMode);
  const candidate = (row?.valueJson as { mode?: unknown } | null)?.mode;
  const parsed = ConnectorModeSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  return getEnv().DEFAULT_CONNECTOR_MODE;
}

export async function setConnectorMode(mode: ConnectorMode, actorUserId?: string): Promise<void> {
  await writeConfigRow(SETTING_KEYS.connectorMode, { mode }, actorUserId);
}

export async function getServiceNowConfig(): Promise<ServiceNowConfig> {
  const row = await readSettingRow(SETTING_KEYS.serviceNow);
  const parsed = ServiceNowConfigSchema.safeParse(row?.valueJson ?? {});
  const cfg = parsed.success ? parsed.data : ServiceNowConfigSchema.parse({});
  return syncLegacyTablesFromSchema(cfg);
}

export async function updateServiceNowConfig(
  config: ServiceNowConfig,
  secrets: { password?: string; clientSecret?: string },
  actorUserId?: string,
): Promise<void> {
  const validated = syncLegacyTablesFromSchema(ServiceNowConfigSchema.parse(config));
  const effectiveSchema = resolveEffectiveCmdbSchema(validated);
  const enabledRels = effectiveSchema.relations.filter((r) => r.enabled);
  const firstByRole = (role: string) => enabledRels.find((r) => r.role === role);
  const compRels = enabledRels.filter((r) => r.role === 'component_to_component');
  const vpnClass = effectiveSchema.classes.find((c) => c.enabled && c.kind === 'vpn');

  const synced: ServiceNowConfig = {
    ...validated,
    cmdbSchema: effectiveSchema,
    relations: {
      appToService:
        firstByRole('app_to_environment')?.relationType || validated.relations.appToService,
      serviceToInfra:
        firstByRole('environment_to_component')?.relationType || validated.relations.serviceToInfra,
      dbToServer:
        compRels.find((r) => r.direction === 'child_to_parent')?.relationType ||
        validated.relations.dbToServer,
      stackToSwitch:
        compRels.find((r) => r.direction === 'parent_to_child')?.relationType ||
        validated.relations.stackToSwitch,
      appDataInterface:
        firstByRole('data_interface')?.relationType || validated.relations.appDataInterface,
    },
    vpnCategories:
      vpnClass && vpnClass.categoryFilter.length > 0
        ? vpnClass.categoryFilter
        : validated.vpnCategories,
  };

  await writeConfigRow(SETTING_KEYS.serviceNow, synced, actorUserId);
  await setSecret(SETTING_KEYS.secretSnowPassword, secrets.password, actorUserId);
  await setSecret(SETTING_KEYS.secretSnowClientSecret, secrets.clientSecret, actorUserId);
}

export async function getCentreonConfig(): Promise<CentreonConfig> {
  const row = await readSettingRow(SETTING_KEYS.centreon);
  const parsed = CentreonConfigSchema.safeParse(row?.valueJson ?? {});
  const cfg = parsed.success ? parsed.data : CentreonConfigSchema.parse({});
  if (cfg.deepLinkTemplate === LEGACY_CENTREON_DEEP_LINK_TEMPLATE) {
    return { ...cfg, deepLinkTemplate: '' };
  }
  return cfg;
}

export async function updateCentreonConfig(
  config: CentreonConfig,
  secrets: { password?: string; apiToken?: string },
  actorUserId?: string,
): Promise<void> {
  const validated = CentreonConfigSchema.parse(config);
  await writeConfigRow(SETTING_KEYS.centreon, validated, actorUserId);
  await setSecret(SETTING_KEYS.secretCentreonPassword, secrets.password, actorUserId);
  await setSecret(SETTING_KEYS.secretCentreonApiToken, secrets.apiToken, actorUserId);
}

export async function getOidcConfig(): Promise<OidcConfig> {
  const row = await readSettingRow(SETTING_KEYS.oidc);
  const parsed = OidcConfigSchema.safeParse(row?.valueJson ?? {});
  return parsed.success ? parsed.data : OidcConfigSchema.parse({});
}

export async function updateOidcConfig(
  config: OidcConfig,
  secrets: { clientSecret?: string },
  actorUserId?: string,
): Promise<void> {
  const validated = OidcConfigSchema.parse(config);

  // Safety guard: cannot disable break-glass local admin unless OIDC is enabled AND an Entra-linked Global Admin exists
  if (!validated.breakGlassLocalEnabled) {
    if (!validated.enabled) {
      throw new Error('Cannot disable break-glass local admin while OIDC SSO is disabled.');
    }
    const db = getDb();
    const [oidcAdmin] = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.globalRole, 'GLOBAL_ADMIN'),
          eq(users.status, 'ACTIVE'),
          isNotNull(users.oidcSubject),
        ),
      )
      .limit(1);
    if (!oidcAdmin) {
      throw new Error(
        'Cannot disable break-glass local admin until at least one active Entra OIDC user holds GLOBAL_ADMIN.',
      );
    }
  }

  await writeConfigRow(SETTING_KEYS.oidc, validated, actorUserId);
  await setSecret(SETTING_KEYS.secretOidcClientSecret, secrets.clientSecret, actorUserId);
}

export async function getNotificationConfig(): Promise<NotificationConfig> {
  const row = await readSettingRow(SETTING_KEYS.notifications);
  const parsed = NotificationConfigSchema.safeParse(row?.valueJson ?? {});
  const cfg = parsed.success ? parsed.data : NotificationConfigSchema.parse({});
  const effective = resolveNotificationOwnerFields(cfg);
  return {
    ...cfg,
    ownerSnowFieldBusinessApp: effective.businessAppField,
    ownerSnowFieldBusinessService: effective.businessServiceField,
  };
}

export async function updateNotificationConfig(
  config: NotificationConfig,
  secrets: { smtpPassword?: string; graphClientSecret?: string; webhookToken?: string },
  actorUserId?: string,
): Promise<void> {
  const validated = NotificationConfigSchema.parse(config);
  await writeConfigRow(SETTING_KEYS.notifications, validated, actorUserId);
  await setSecret(SETTING_KEYS.secretSmtpPassword, secrets.smtpPassword, actorUserId);
  await setSecret(SETTING_KEYS.secretGraphClientSecret, secrets.graphClientSecret, actorUserId);
  await setSecret(SETTING_KEYS.secretWebhookToken, secrets.webhookToken, actorUserId);
}

export async function getChangePolicyConfig(): Promise<ChangePolicyConfig> {
  const row = await readSettingRow(SETTING_KEYS.changePolicy);
  const parsed = ChangePolicyConfigSchema.safeParse(row?.valueJson ?? {});
  return parsed.success ? parsed.data : ChangePolicyConfigSchema.parse({});
}

export async function updateChangePolicyConfig(
  config: ChangePolicyConfig,
  actorUserId?: string,
): Promise<void> {
  const validated = ChangePolicyConfigSchema.parse(config);
  await writeConfigRow(SETTING_KEYS.changePolicy, validated, actorUserId);
}

/**
 * Validates an uploaded base64 logo data URL (PNG, JPEG, WebP, or sanitized SVG).
 */
export function validateLogoDataUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > 350_000) {
    throw new Error('Logo image is too large (max ~250 KB before encoding).');
  }
  const match = /^data:image\/(png|jpeg|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);
  if (!match) {
    throw new Error('Logo must be a base64-encoded PNG, JPEG, WebP, or SVG image.');
  }
  if (match[1] === 'svg+xml') {
    const svg = Buffer.from(match[2]!, 'base64').toString('utf8');
    if (
      /<script\b/i.test(svg) ||
      /\bon[a-z]+\s*=/i.test(svg) ||
      /javascript:/i.test(svg) ||
      /<foreignObject\b/i.test(svg) ||
      /<iframe\b/i.test(svg)
    ) {
      throw new Error('SVG logo contains disallowed active content.');
    }
  }
  return trimmed;
}

export async function getUiBrandingConfig(): Promise<UiBrandingConfig> {
  const row = await readSettingRow(SETTING_KEYS.uiBranding);
  const parsed = UiBrandingConfigSchema.safeParse(row?.valueJson ?? {});
  return parsed.success ? parsed.data : UiBrandingConfigSchema.parse({});
}

export async function updateUiBrandingConfig(
  config: UiBrandingConfig,
  actorUserId?: string,
): Promise<UiBrandingConfig> {
  const safeLogo = validateLogoDataUrl(config.logoDataUrl);
  const validated = UiBrandingConfigSchema.parse({ ...config, logoDataUrl: safeLogo });
  await writeConfigRow(SETTING_KEYS.uiBranding, validated, actorUserId);
  return validated;
}

export async function getDbSnapshotConfig(): Promise<DbSnapshotConfig> {
  const row = await readSettingRow(SETTING_KEYS.dbSnapshots);
  const parsed = DbSnapshotConfigSchema.safeParse(row?.valueJson ?? {});
  return parsed.success ? parsed.data : DbSnapshotConfigSchema.parse({});
}

export async function updateDbSnapshotConfig(
  config: DbSnapshotConfig,
  actorUserId?: string,
): Promise<DbSnapshotConfig> {
  const validated = DbSnapshotConfigSchema.parse(config);
  await writeConfigRow(SETTING_KEYS.dbSnapshots, validated, actorUserId);
  return validated;
}

export async function getRedactedAdminSettings() {
  const [
    connectorMode,
    serviceNow,
    centreon,
    oidc,
    notifications,
    changePolicy,
    uiBranding,
    dbSnapshots,
    snowPassword,
    snowClientSecret,
    centreonPassword,
    centreonApiToken,
    oidcClientSecret,
    smtpPassword,
    graphClientSecret,
    webhookToken,
  ] = await Promise.all([
    getConnectorMode(),
    getServiceNowConfig(),
    getCentreonConfig(),
    getOidcConfig(),
    getNotificationConfig(),
    getChangePolicyConfig(),
    getUiBrandingConfig(),
    getDbSnapshotConfig(),
    getMaskedSecret(SETTING_KEYS.secretSnowPassword),
    getMaskedSecret(SETTING_KEYS.secretSnowClientSecret),
    getMaskedSecret(SETTING_KEYS.secretCentreonPassword),
    getMaskedSecret(SETTING_KEYS.secretCentreonApiToken),
    getMaskedSecret(SETTING_KEYS.secretOidcClientSecret),
    getMaskedSecret(SETTING_KEYS.secretSmtpPassword),
    getMaskedSecret(SETTING_KEYS.secretGraphClientSecret),
    getMaskedSecret(SETTING_KEYS.secretWebhookToken),
  ]);

  return {
    connectorMode,
    serviceNow: {
      config: serviceNow,
      secrets: {
        password: snowPassword,
        clientSecret: snowClientSecret,
      },
    },
    centreon: {
      config: centreon,
      secrets: {
        password: centreonPassword,
        apiToken: centreonApiToken,
      },
    },
    oidc: {
      config: oidc,
      redirectUri: getOidcRedirectUri(),
      secrets: {
        clientSecret: oidcClientSecret,
      },
    },
    notifications: {
      config: notifications,
      secrets: {
        smtpPassword,
        graphClientSecret,
        webhookToken,
      },
    },
    changePolicy,
    uiBranding,
    dbSnapshots,
  };
}
