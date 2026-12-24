import { z } from 'zod';
import { CmdbItemKindSchema } from './cmdb.js';

export const MaskedSecretSchema = z.object({
  hasValue: z.boolean(),
  masked: z.string().nullable(),
});
export type MaskedSecret = z.infer<typeof MaskedSecretSchema>;

export const MASK_PLACEHOLDER = '••••••••';

/**
 * Formats a stored secret for UI display showing only the first 3 characters followed by bullets
 * so operators can distinguish rotated credentials without exposing secret values.
 */
export function formatMaskedSecretPreview(plaintext: string | null | undefined): string | null {
  if (!plaintext) return null;
  const trimmed = plaintext.trim();
  if (!trimmed) return null;
  if (trimmed.length >= 4) {
    return `${trimmed.slice(0, 3)}•••••`;
  }
  return MASK_PLACEHOLDER;
}

export function isMaskedOrEmpty(value: string | undefined | null): boolean {
  if (value === undefined || value === null) return true;
  const trimmed = value.trim();
  return trimmed === '' || trimmed === MASK_PLACEHOLDER || /^.{0,3}•{5,}$/.test(trimmed);
}

export const ConnectorModeSchema = z.enum(['mock', 'live']);
export type ConnectorMode = z.infer<typeof ConnectorModeSchema>;

export const CmdbClassRuleSchema = z.object({
  id: z.string().min(1).max(64),
  sysClassName: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(120),
  kind: CmdbItemKindSchema,
  matchMode: z.enum(['exact', 'contains']).default('exact'),
  categoryFilter: z.array(z.string().trim().min(1)).default([]),
  showOnDiagram: z.boolean().default(true),
  enabled: z.boolean().default(true),
});
export type CmdbClassRule = z.infer<typeof CmdbClassRuleSchema>;

export const CmdbRelationRoleSchema = z.enum([
  'app_to_environment',
  'environment_to_component',
  'component_to_component',
  'data_interface',
]);
export type CmdbRelationRole = z.infer<typeof CmdbRelationRoleSchema>;

export const CmdbRelationDirectionSchema = z.enum(['parent_to_child', 'child_to_parent', 'both']);
export type CmdbRelationDirection = z.infer<typeof CmdbRelationDirectionSchema>;

export const CmdbRelationRuleSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  role: CmdbRelationRoleSchema,
  relationType: z.string().trim().min(1).max(160),
  direction: CmdbRelationDirectionSchema.default('parent_to_child'),
  fromClasses: z.array(z.string().trim().min(1)).default([]),
  toClasses: z.array(z.string().trim().min(1)).default([]),
  edgeLabel: z.string().max(64).default(''),
  edgeStyle: z.enum(['solid', 'dashed']).default('solid'),
  enabled: z.boolean().default(true),
});
export type CmdbRelationRule = z.infer<typeof CmdbRelationRuleSchema>;

export const CmdbHaPoolRuleSchema = z.object({
  enabled: z.boolean().default(true),
  poolClasses: z.array(z.string().trim().min(1)).default(['cmdb_ci_lb_pool']),
  memberRelationTypes: z.array(z.string().trim().min(1)).default(['Depends on::Used by']),
  memberDirection: CmdbRelationDirectionSchema.default('parent_to_child'),
  defaultMinHealthy: z.number().int().min(1).max(20).default(1),
});
export type CmdbHaPoolRule = z.infer<typeof CmdbHaPoolRuleSchema>;

export const CmdbSchemaConfigSchema = z.object({
  maxTraversalDepth: z.number().int().min(1).max(5).default(5),
  classes: z.array(CmdbClassRuleSchema).default([]),
  relations: z.array(CmdbRelationRuleSchema).default([]),
  /** Deprecated: kept optional solely for backwards compatibility with previously stored JSON. */
  haPoolRule: CmdbHaPoolRuleSchema.optional(),
});
export type CmdbSchemaConfig = z.infer<typeof CmdbSchemaConfigSchema>;

export function matchesClassPattern(
  sysClassName: string | null | undefined,
  pattern: string,
  matchMode: 'exact' | 'contains' = 'exact',
): boolean {
  const cls = (sysClassName ?? '').trim().toLowerCase();
  const pat = pattern.trim().toLowerCase();
  if (!cls || !pat) return false;
  if (cls === pat) return true;
  if (matchMode !== 'contains') return false;
  if (cls.includes(pat)) return true;
  if (pat.startsWith('cmdb_ci_')) {
    const suffix = pat.slice('cmdb_ci_'.length);
    if (suffix && cls.includes(suffix)) return true;
  }
  if (pat === 'cmdb_ci' && cls.startsWith('cmdb_ci')) {
    return true;
  }
  return false;
}

export function createDefaultCmdbSchema(
  tables?: Partial<ServiceNowConfig['tables']>,
  relations?: Partial<ServiceNowConfig['relations']>,
  vpnCategories?: string[],
): CmdbSchemaConfig {
  const businessAppTable = tables?.businessApp?.trim() || 'cmdb_ci_business_app';
  const businessServiceTable = tables?.businessService?.trim() || 'cmdb_ci_service';
  const serverTable = tables?.server?.trim() || 'cmdb_ci_server';
  const dbTable = tables?.database?.trim() || 'cmdb_ci_database';
  const cloudTable = tables?.cloudResource?.trim() || 'cmdb_ci_cmp_resource';
  const networkTable = tables?.networkDevice?.trim() || 'cmdb_ci_netgear';
  const diTable = tables?.dataInterface?.trim() || 'u_cmdb_ci_data_interface';
  const genericTable = tables?.genericCi?.trim() || 'cmdb_ci';

  const normalizedCloudPattern =
    cloudTable.toLowerCase() === 'cmdb_ci_cloud_resource' ? 'cmdb_ci_cmp_resource' : cloudTable;

  return {
    maxTraversalDepth: 5,
    classes: [
      {
        id: 'vpn',
        sysClassName: genericTable,
        label: 'VPN',
        kind: 'vpn',
        matchMode: 'exact',
        categoryFilter:
          vpnCategories && vpnCategories.length > 0 ? vpnCategories : ['VPN-P2S', 'VPN-S2S'],
        showOnDiagram: true,
        enabled: true,
      },
      {
        id: 'wireless_ap',
        sysClassName: networkTable,
        label: 'Wireless Access Point',
        kind: 'network_device',
        matchMode: 'exact',
        categoryFilter: ['Wireless Access Point'],
        showOnDiagram: false,
        enabled: true,
      },
      {
        id: 'business_app',
        sysClassName: businessAppTable,
        label: 'Business Application',
        kind: 'business_app',
        matchMode: 'exact',
        categoryFilter: [],
        showOnDiagram: true,
        enabled: true,
      },
      {
        id: 'business_service',
        sysClassName: businessServiceTable,
        label: 'Business Service (Environment)',
        kind: 'business_service',
        matchMode: 'exact',
        categoryFilter: [],
        showOnDiagram: true,
        enabled: true,
      },
      {
        id: 'data_interface',
        sysClassName: diTable,
        label: 'Data Interface',
        kind: 'data_interface',
        matchMode: 'exact',
        categoryFilter: [],
        showOnDiagram: false,
        enabled: true,
      },
      {
        id: 'lb_service',
        sysClassName: 'cmdb_ci_lb_service',
        label: 'Load Balancer Service',
        kind: 'load_balancer',
        matchMode: 'exact',
        categoryFilter: [],
        showOnDiagram: true,
        enabled: true,
      },
      {
        id: 'lb_pool',
        sysClassName: 'cmdb_ci_lb_pool',
        label: 'Load Balancer Pool',
        kind: 'ha_pool',
        matchMode: 'exact',
        categoryFilter: [],
        showOnDiagram: true,
        enabled: true,
      },
      {
        id: 'database',
        sysClassName: dbTable,
        label: 'Database',
        kind: 'database',
        matchMode: 'exact',
        categoryFilter: [],
        showOnDiagram: true,
        enabled: true,
      },
      {
        id: 'cloud_resource',
        sysClassName: normalizedCloudPattern,
        label: 'Cloud Resource (CMP)',
        kind: 'cloud_resource',
        matchMode: 'exact',
        categoryFilter: [],
        showOnDiagram: true,
        enabled: true,
      },
      {
        id: 'network_netgear',
        sysClassName: networkTable,
        label: 'Network Gear (Switch / Router / Firewall)',
        kind: 'network_device',
        matchMode: 'exact',
        categoryFilter: [],
        showOnDiagram: true,
        enabled: true,
      },
      {
        id: 'server',
        sysClassName: serverTable,
        label: 'Server',
        kind: 'server',
        matchMode: 'exact',
        categoryFilter: [],
        showOnDiagram: true,
        enabled: true,
      },
      {
        id: 'workstation',
        sysClassName: 'cmdb_ci_computer',
        label: 'Workstation / Computer',
        kind: 'workstation',
        matchMode: 'exact',
        categoryFilter: [],
        showOnDiagram: false,
        enabled: false,
      },
      {
        id: 'generic_ci',
        sysClassName: genericTable,
        label: 'Generic CI',
        kind: 'generic_ci',
        matchMode: 'exact',
        categoryFilter: [],
        showOnDiagram: true,
        enabled: true,
      },
    ],
    relations: [
      {
        id: 'app-to-service',
        label: 'Business App → Business Service (Environment)',
        role: 'app_to_environment',
        relationType: relations?.appToService?.trim() || 'Instantiates::Instance of',
        direction: 'parent_to_child',
        fromClasses: [businessAppTable],
        toClasses: [businessServiceTable],
        edgeLabel: '',
        edgeStyle: 'solid',
        enabled: true,
      },
      {
        id: 'service-to-infra',
        label: 'Business Service (Environment) → Component',
        role: 'environment_to_component',
        relationType: relations?.serviceToInfra?.trim() || 'Depends on::Used by',
        direction: 'parent_to_child',
        fromClasses: [businessServiceTable],
        toClasses: [networkTable, 'cmdb_ci_lb_service', normalizedCloudPattern, serverTable],
        edgeLabel: '',
        edgeStyle: 'solid',
        enabled: true,
      },
      {
        id: 'lb-service-to-pool-depends',
        label: 'LB Service → LB Pool',
        role: 'component_to_component',
        relationType: 'Depends on::Used by',
        direction: 'parent_to_child',
        fromClasses: ['cmdb_ci_lb_service'],
        toClasses: ['cmdb_ci_lb_pool'],
        edgeLabel: 'Pool',
        edgeStyle: 'solid',
        enabled: true,
      },
      {
        id: 'lb-pool-to-server',
        label: 'LB Pool → Component',
        role: 'component_to_component',
        relationType: 'Depends on::Used by',
        direction: 'parent_to_child',
        fromClasses: ['cmdb_ci_lb_pool'],
        toClasses: [serverTable, normalizedCloudPattern, 'cmdb_ci_lb_service'],
        edgeLabel: 'Member',
        edgeStyle: 'dashed',
        enabled: true,
      },
      {
        id: 'db-to-server',
        label: 'Database server → Database',
        role: 'component_to_component',
        relationType: relations?.dbToServer?.trim() || 'Hosted on::Hosts',
        direction: 'child_to_parent',
        fromClasses: [serverTable, normalizedCloudPattern],
        toClasses: [dbTable],
        edgeLabel: 'Hosts',
        edgeStyle: 'solid',
        enabled: true,
      },
      {
        id: 'stack-to-switch',
        label: 'Switch Stack → Switch',
        role: 'component_to_component',
        relationType: relations?.stackToSwitch?.trim() || 'Members::Member of',
        direction: 'parent_to_child',
        fromClasses: [networkTable],
        toClasses: [networkTable],
        edgeLabel: 'Member',
        edgeStyle: 'dashed',
        enabled: true,
      },
      {
        id: 'app-data-interface',
        label: 'Business App ↔ Data Interface',
        role: 'data_interface',
        relationType: relations?.appDataInterface?.trim() || 'Receives data from::Sends data to',
        direction: 'both',
        fromClasses: [],
        toClasses: [],
        edgeLabel: '',
        edgeStyle: 'dashed',
        enabled: true,
      },
    ],
  };
}

export const DEFAULT_CMDB_SCHEMA: CmdbSchemaConfig = createDefaultCmdbSchema();

export const ServiceNowConfigSchema = z.object({
  instanceUrl: z.string().default(''),
  authMode: z.enum(['basic', 'oauth2_client_credentials']).default('basic'),
  username: z.string().default(''),
  clientId: z.string().default(''),
  // Table names (configurable to match instance customization)
  tables: z
    .object({
      businessApp: z.string().default('cmdb_ci_business_app'),
      businessService: z.string().default('cmdb_ci_service'),
      server: z.string().default('cmdb_ci_server'),
      database: z.string().default('cmdb_ci_database'),
      cloudResource: z.string().default('cmdb_ci_cmp_resource'),
      networkDevice: z.string().default('cmdb_ci_netgear'),
      dataInterface: z.string().default('u_cmdb_ci_data_interface'),
      genericCi: z.string().default('cmdb_ci'),
      relationships: z.string().default('cmdb_rel_ci'),
      changeRequest: z.string().default('change_request'),
    })
    .prefault({}),
  // Relation type names matching cmdb_rel_ci.type.name
  relations: z
    .object({
      appToService: z.string().default('Instantiates::Instance of'),
      serviceToInfra: z.string().default('Depends on::Used by'),
      dbToServer: z.string().default('Hosted on::Hosts'),
      stackToSwitch: z.string().default('Members::Member of'),
      appDataInterface: z.string().default('Receives data from::Sends data to'),
    })
    .prefault({}),
  // Custom fields
  fields: z
    .object({
      itDomain: z.string().default('u_it_domain'),
      businessCriticality: z.string().default('u_business_criticality'),
    })
    .prefault({}),
  vpnCategories: z.array(z.string()).default(['VPN-P2S', 'VPN-S2S']),
  cmdbSchema: CmdbSchemaConfigSchema.optional(),
  autoSyncEnabled: z.boolean().default(true),
  catalogSyncIntervalMinutes: z.number().int().min(5).max(10080).default(240),
  allowedChangeStates: z
    .array(z.string())
    .default(['scheduled', 'implement', 'authorize', '-2', '-1', '-3']),
  verifyTls: z.boolean().default(true),
  customCaCertPem: z.string().default(''),
});
export type ServiceNowConfig = z.infer<typeof ServiceNowConfigSchema>;

export function resolveEffectiveCmdbSchema(cfg: ServiceNowConfig): CmdbSchemaConfig {
  if (
    cfg.cmdbSchema &&
    (cfg.cmdbSchema.classes.length > 0 || cfg.cmdbSchema.relations.length > 0)
  ) {
    return cfg.cmdbSchema;
  }
  return createDefaultCmdbSchema(cfg.tables, cfg.relations, cfg.vpnCategories);
}

const LEGACY_TABLE_KIND_MAP: Array<{
  kind: z.infer<typeof CmdbItemKindSchema>;
  tableKey: keyof Pick<
    ServiceNowConfig['tables'],
    | 'businessApp'
    | 'businessService'
    | 'server'
    | 'database'
    | 'cloudResource'
    | 'networkDevice'
    | 'dataInterface'
    | 'genericCi'
  >;
}> = [
  { kind: 'business_app', tableKey: 'businessApp' },
  { kind: 'business_service', tableKey: 'businessService' },
  { kind: 'server', tableKey: 'server' },
  { kind: 'database', tableKey: 'database' },
  { kind: 'cloud_resource', tableKey: 'cloudResource' },
  { kind: 'network_device', tableKey: 'networkDevice' },
  { kind: 'data_interface', tableKey: 'dataInterface' },
  { kind: 'generic_ci', tableKey: 'genericCi' },
];

/**
 * Synchronizes legacy `tables.*` entries from enabled `cmdbSchema.classes` rules by kind,
 * preferring unscoped rules (`categoryFilter.length === 0`) over category-scoped presets.
 * Preserves `tables.relationships` and `tables.changeRequest`.
 */
export function syncLegacyTablesFromSchema(cfg: ServiceNowConfig): ServiceNowConfig {
  const effectiveSchema = resolveEffectiveCmdbSchema(cfg);
  const enabledClasses = effectiveSchema.classes.filter((c) => c.enabled);
  const nextTables: ServiceNowConfig['tables'] = { ...cfg.tables };

  for (const { kind, tableKey } of LEGACY_TABLE_KIND_MAP) {
    const match =
      enabledClasses.find((c) => c.kind === kind && c.categoryFilter.length === 0) ??
      enabledClasses.find((c) => c.kind === kind);
    const trimmed = match?.sysClassName.trim();
    if (trimmed) {
      nextTables[tableKey] = trimmed;
    }
  }

  return {
    ...cfg,
    tables: nextTables,
    cmdbSchema: effectiveSchema,
  };
}

export function extractSnowFieldDisplay(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') {
    const obj = value as { display_value?: unknown; value?: unknown };
    const candidate = obj.display_value ?? obj.value ?? '';
    const s = String(candidate).trim();
    return s || null;
  }
  const s = String(value).trim();
  return s || null;
}

export function extractDeviceType(
  attributes: Record<string, unknown> | null | undefined,
): string | null {
  if (!attributes) return null;
  return extractSnowFieldDisplay(attributes.device_type);
}

export function classifyCmdbItem(
  sysClassName: string,
  category: string | null | undefined,
  schema: CmdbSchemaConfig,
  deviceType?: string | null,
): { kind: z.infer<typeof CmdbItemKindSchema>; showOnDiagram: boolean } {
  const enabledClasses = schema.classes.filter((c) => c.enabled);
  const catUpper = (category ?? '').trim().toUpperCase();
  const dtUpper = (deviceType ?? '').trim().toUpperCase();

  // Pass 1: category / device_type-scoped rules (e.g. VPN on cmdb_ci, or AP/Switch/Router/Firewall on cmdb_ci_netgear) take precedence
  for (const rule of enabledClasses) {
    if (rule.categoryFilter.length === 0) continue;
    const isGenericBase = rule.sysClassName.trim().toLowerCase() === 'cmdb_ci';
    if (!isGenericBase && !matchesClassPattern(sysClassName, rule.sysClassName, rule.matchMode)) {
      continue;
    }
    const matched = rule.categoryFilter.some((f) => {
      const fUp = f.trim().toUpperCase();
      if (!fUp) return false;
      return (
        catUpper === fUp ||
        catUpper.includes(fUp) ||
        (Boolean(dtUpper) && (dtUpper === fUp || dtUpper.includes(fUp)))
      );
    });
    if (matched) {
      return { kind: rule.kind, showOnDiagram: rule.showOnDiagram };
    }
  }

  // Pass 2: class-name rules in priority order
  for (const rule of enabledClasses) {
    if (rule.categoryFilter.length > 0) continue;
    if (matchesClassPattern(sysClassName, rule.sysClassName, rule.matchMode)) {
      return { kind: rule.kind, showOnDiagram: rule.showOnDiagram };
    }
  }

  return { kind: 'generic_ci', showOnDiagram: true };
}

export function matchesClassFilterList(
  item: { sysClassName?: string | null; kind?: string | null },
  classFilters: string[],
): boolean {
  if (!classFilters || classFilters.length === 0) return true;
  const clsLower = (item.sysClassName ?? '').trim().toLowerCase();
  const kindLower = (item.kind ?? '').trim().toLowerCase();
  return classFilters.some((f) => {
    const trimmed = f.trim().toLowerCase();
    if (!trimmed) return false;
    return (
      (Boolean(clsLower) && clsLower === trimmed) || (Boolean(kindLower) && kindLower === trimmed)
    );
  });
}

export const LEGACY_CENTREON_DEEP_LINK_TEMPLATE =
  '{baseUrl}/centreon/monitoring/resources?filter=%7B%22search%22%3A%22{hostName}%22%7D';

const ruleBase = z.object({
  enabled: z.boolean(),
  ownerClass: z.string().trim().min(1).max(120),
  separator: z.string().min(1).max(16),
});

export const DiagramMonitoringRulesSchema = z.object({
  network: ruleBase.extend({
    checkPrefix: z.string().min(1).max(120),
    pathPrefix: z.string().max(250),
  }),
  cloud: ruleBase,
  allowLbPoolMembers: z.boolean(),
});
export type DiagramMonitoringRules = z.infer<typeof DiagramMonitoringRulesSchema>;
export const DiagramMonitoringOverridesSchema = DiagramMonitoringRulesSchema.partial().strict();
export type DiagramMonitoringOverrides = z.infer<typeof DiagramMonitoringOverridesSchema>;
export const DEFAULT_DIAGRAM_MONITORING_RULES: DiagramMonitoringRules = {
  network: {
    enabled: true,
    ownerClass: 'cmdb_ci_netgear',
    separator: '/',
    checkPrefix: 'Vserver-',
    pathPrefix: '',
  },
  cloud: { enabled: true, ownerClass: 'cmdb_ci_cmp_resource', separator: '/' },
  allowLbPoolMembers: true,
};

export const CentreonConfigSchema = z.object({
  baseUrl: z.string().default(''),
  apiVersion: z.string().trim().min(1).max(64).default('latest'),
  authMode: z.enum(['credentials', 'api_token']).default('api_token'),
  username: z.string().default(''),
  autoSyncEnabled: z.boolean().default(true),
  pollingIntervalSeconds: z.number().int().min(15).max(86400).default(300),
  syncConcurrency: z.number().int().min(1).max(16).default(8),
  verifyTls: z.boolean().default(true),
  customCaCertPem: z.string().default(''),
  // Empty string uses the built-in Centreon 26.10 Resources Status deep-link builder
  deepLinkTemplate: z.string().default(''),
  autoMatch: z
    .object({
      enabled: z.boolean().default(true),
      sourceFields: z
        .array(z.enum(['name', 'fqdn', 'ip_address']))
        .default(['fqdn', 'name', 'ip_address']),
      targetFields: z
        .array(z.enum(['name', 'alias', 'address']))
        .default(['name', 'alias', 'address']),
      caseInsensitive: z.boolean().default(true),
      stripFqdnDomain: z.boolean().default(true),
    })
    .prefault({}),
  diagramMonitoring: DiagramMonitoringRulesSchema.default(DEFAULT_DIAGRAM_MONITORING_RULES),
  downtimeSuppressesCritical: z.boolean().default(false),
});
export type CentreonConfig = z.infer<typeof CentreonConfigSchema>;

export const OidcConfigSchema = z.object({
  enabled: z.boolean().default(false),
  tenantId: z.string().default(''),
  issuerUrl: z.string().default(''),
  clientId: z.string().default(''),
  scopes: z.string().default('openid profile email'),
  breakGlassLocalEnabled: z.boolean().default(true),
});
export type OidcConfig = z.infer<typeof OidcConfigSchema>;

export const OwnerLookupLevelSchema = z.enum([
  'business_app',
  'business_service',
  'business_service_then_app',
  'business_app_then_service',
]);
export type OwnerLookupLevel = z.infer<typeof OwnerLookupLevelSchema>;

export const NotificationConfigSchema = z.object({
  /** Master switch: if false, NO change/downtime notifications are sent or created at all */
  enabled: z.boolean().default(true),
  inAppEnabled: z.boolean().default(true),
  /** ServiceNow IT Owner resolution settings */
  ownerLookupLevel: OwnerLookupLevelSchema.default('business_app'),
  /** Legacy fallback field kept for backwards compatibility with existing stored configs */
  ownerSnowField: z.string().default('owned_by'),
  ownerSnowFieldBusinessApp: z.string().default(''),
  ownerSnowFieldBusinessService: z.string().default(''),
  /** Fine-grained recipient controls */
  notifySnowItOwner: z.boolean().default(true),
  notifyBusinessServiceStakeholders: z.boolean().default(false),
  stakeholdersSnowField: z.string().default('stakeholders'),
  notifyDomainManagers: z.boolean().default(false),
  notifyTeamManagers: z.boolean().default(true),
  notifyTeamEditors: z.boolean().default(false),
  extraStaticRecipients: z.array(z.string().email()).default([]),
  /** Optional channel: SMTP */
  smtp: z
    .object({
      enabled: z.boolean().default(false),
      host: z.string().default(''),
      port: z.number().int().min(1).max(65535).default(587),
      secure: z.boolean().default(false),
      username: z.string().default(''),
      fromAddress: z.string().default('noreply@snow-bam.local'),
    })
    .prefault({}),
  /** Optional channel: Microsoft Graph API (M365 sendMail via OAuth2 Client Credentials) */
  graphApiM365: z
    .object({
      enabled: z.boolean().default(false),
      tenantId: z.string().default(''),
      clientId: z.string().default(''),
      senderUpn: z.string().default(''),
    })
    .prefault({}),
  /** Optional channel: Generic HTTP Webhook (Teams / Slack / Power Automate) */
  webhook: z
    .object({
      enabled: z.boolean().default(false),
      url: z.string().default(''),
      format: z.enum(['generic', 'teams', 'slack']).default('generic'),
    })
    .prefault({}),
});
export type NotificationConfig = z.infer<typeof NotificationConfigSchema>;

export function resolveNotificationOwnerFields(
  cfg: Pick<
    NotificationConfig,
    'ownerSnowField' | 'ownerSnowFieldBusinessApp' | 'ownerSnowFieldBusinessService'
  >,
): { businessAppField: string; businessServiceField: string } {
  const legacyFallback = cfg.ownerSnowField?.trim() || 'owned_by';
  return {
    businessAppField: cfg.ownerSnowFieldBusinessApp?.trim() || legacyFallback,
    businessServiceField: cfg.ownerSnowFieldBusinessService?.trim() || legacyFallback,
  };
}

export const ChangePolicyConfigSchema = z.object({
  /** If true, manual (non-CHG) downtime windows are disabled globally */
  requireApprovedChg: z.boolean().default(false),
  /** If true, safeguard coordination modal is always shown even for editors */
  alwaysRequireSafeguard: z.boolean().default(false),
});
export type ChangePolicyConfig = z.infer<typeof ChangePolicyConfigSchema>;

export const UiBrandingPresetSchema = z.enum([
  'indigo-modern',
  'emerald-court',
  'ocean-slate',
  'amber-carbon',
  'violet-dusk',
  'custom',
]);
export type UiBrandingPreset = z.infer<typeof UiBrandingPresetSchema>;

export const UiBrandingConfigSchema = z.object({
  preset: UiBrandingPresetSchema.default('indigo-modern'),
  appTitle: z.string().trim().min(1).max(48).default('Snow-BAM'),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#4f46e5'),
  primaryHoverColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#4338ca'),
  darkPrimaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#6366f1'),
  darkPrimaryHoverColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#818cf8'),
  accentSecondaryColor: z
    .string()
    .regex(/^(#[0-9a-fA-F]{6})?$/)
    .default(''),
  logoDataUrl: z.string().max(350_000).default(''),
});
export type UiBrandingConfig = z.infer<typeof UiBrandingConfigSchema>;

export interface UiBrandingPresetOption {
  id: Exclude<UiBrandingPreset, 'custom'>;
  label: string;
  description: string;
  primaryColor: string;
  primaryHoverColor: string;
  darkPrimaryColor: string;
  darkPrimaryHoverColor: string;
  accentSecondaryColor: string;
}

export const UI_BRANDING_PRESETS: UiBrandingPresetOption[] = [
  {
    id: 'indigo-modern',
    label: 'Indigo Modern',
    description: 'Clean indigo enterprise palette',
    primaryColor: '#4f46e5',
    primaryHoverColor: '#4338ca',
    darkPrimaryColor: '#6366f1',
    darkPrimaryHoverColor: '#818cf8',
    accentSecondaryColor: '',
  },
  {
    id: 'emerald-court',
    label: 'Emerald Court',
    description: 'Classic deep green heritage palette',
    primaryColor: '#004526',
    primaryHoverColor: '#006633',
    darkPrimaryColor: '#10b981',
    darkPrimaryHoverColor: '#34d399',
    accentSecondaryColor: '#c8102e',
  },
  {
    id: 'ocean-slate',
    label: 'Ocean Slate',
    description: 'Crisp blue cloud-ops palette',
    primaryColor: '#0369a1',
    primaryHoverColor: '#0284c7',
    darkPrimaryColor: '#38bdf8',
    darkPrimaryHoverColor: '#7dd3fc',
    accentSecondaryColor: '',
  },
  {
    id: 'amber-carbon',
    label: 'Amber Carbon',
    description: 'Warm high-contrast amber palette',
    primaryColor: '#b45309',
    primaryHoverColor: '#d97706',
    darkPrimaryColor: '#f59e0b',
    darkPrimaryHoverColor: '#fbbf24',
    accentSecondaryColor: '',
  },
  {
    id: 'violet-dusk',
    label: 'Violet Dusk',
    description: 'Refined violet observability palette',
    primaryColor: '#6d28d9',
    primaryHoverColor: '#7c3aed',
    darkPrimaryColor: '#a78bfa',
    darkPrimaryHoverColor: '#c4b5fd',
    accentSecondaryColor: '',
  },
];

export const DbSnapshotConfigSchema = z.object({
  enabled: z.boolean().default(false),
  intervalHours: z.number().int().min(1).max(720).default(24),
  maxSnapshots: z.number().int().min(1).max(50).default(7),
  includeSecrets: z.boolean().default(true),
});
export type DbSnapshotConfig = z.infer<typeof DbSnapshotConfigSchema>;
