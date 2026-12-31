import type { PoolServiceCheck } from '@snow-bam/shared';
import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  jsonb,
  integer,
  doublePrecision,
  primaryKey,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | INVITED | DISABLED
    globalRole: text('global_role'), // GLOBAL_ADMIN | GLOBAL_EDITOR | GLOBAL_READER | null
    oidcSubject: text('oidc_subject'),
    isLocalAccount: boolean('is_local_account').notNull().default(false),
    passwordHash: text('password_hash'),
    locale: text('locale').notNull().default('en'),
    theme: text('theme').notNull().default('light'),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('users_email_idx').on(t.email),
    uniqueIndex('users_oidc_subject_idx').on(t.oidcSubject),
  ],
);

export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    impersonatedUserId: uuid('impersonated_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('user_sessions_token_hash_idx').on(t.tokenHash),
    index('user_sessions_user_id_idx').on(t.userId),
    index('user_sessions_expires_at_idx').on(t.expiresAt),
  ],
);

export const oidcAuthStates = pgTable(
  'oidc_auth_states',
  {
    state: text('state').primaryKey(),
    nonce: text('nonce').notNull(),
    codeVerifier: text('code_verifier').notNull(),
    redirectTo: text('redirect_to').notNull().default('/'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('oidc_auth_states_expires_at_idx').on(t.expiresAt)],
);

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  valueJson: jsonb('value_json').notNull().default({}),
  secretCiphertext: text('secret_ciphertext'),
  secretIv: text('secret_iv'),
  secretTag: text('secret_tag'),
  secretKeyId: text('secret_key_id'),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email'),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id'),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('audit_logs_created_at_idx').on(t.createdAt),
    index('audit_logs_target_created_at_idx').on(t.targetType, t.targetId, t.createdAt),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    recipientUserId: uuid('recipient_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    body: text('body').notNull(),
    category: text('category').notNull().default('downtime'),
    environmentId: uuid('environment_id'),
    chgNumber: text('chg_number'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('notifications_recipient_idx').on(t.recipientUserId, t.createdAt)],
);

export const domains = pgTable(
  'domains',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    snowItDomainFilter: text('snow_it_domain_filter'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('domains_name_idx').on(t.name)],
);

export const domainMemberships = pgTable(
  'domain_memberships',
  {
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(), // DOMAIN_MANAGER | DOMAIN_VIEWER
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.domainId, t.userId] }),
    index('domain_memberships_user_idx').on(t.userId),
  ],
);

export const teams = pgTable(
  'teams',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    snowManagedByGroupFilter: text('snow_managed_by_group_filter'),
    snowManagedByGroupFilters: jsonb('snow_managed_by_group_filters')
      .$type<string[]>()
      .notNull()
      .default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('teams_domain_name_idx').on(t.domainId, t.name)],
);

export const teamMemberships = pgTable(
  'team_memberships',
  {
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(), // TEAM_MANAGER | TEAM_EDITOR | TEAM_VIEWER
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.userId] }),
    index('team_memberships_user_idx').on(t.userId),
  ],
);

export const cmdbItems = pgTable(
  'cmdb_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sysId: text('sys_id').notNull(),
    sysClassName: text('sys_class_name').notNull(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    fqdn: text('fqdn'),
    ipAddress: text('ip_address'),
    category: text('category'),
    manufacturer: text('manufacturer'),
    os: text('os'),
    itDomain: text('it_domain'),
    businessCriticality: text('business_criticality'),
    operationalStatus: text('operational_status'),
    ownedBy: text('owned_by'),
    ownedByEmail: text('owned_by_email'),
    itApplicationOwner: text('it_application_owner'),
    managedByGroup: text('managed_by_group'),
    supportGroup: text('support_group'),
    description: text('description'),
    environmentName: text('environment_name'),
    snowDeepLink: text('snow_deep_link'),
    attributes: jsonb('attributes').notNull().default({}),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('cmdb_items_sys_id_idx').on(t.sysId),
    index('cmdb_items_kind_idx').on(t.kind),
    index('cmdb_items_it_domain_idx').on(t.itDomain),
  ],
);

export const cmdbRelations = pgTable(
  'cmdb_relations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    parentSysId: text('parent_sys_id').notNull(),
    childSysId: text('child_sys_id').notNull(),
    relationType: text('relation_type').notNull(),
    source: text('source').notNull().default('cmdb'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('cmdb_relations_unique_idx').on(t.parentSysId, t.childSysId, t.relationType),
    index('cmdb_relations_parent_idx').on(t.parentSysId),
    index('cmdb_relations_child_idx').on(t.childSysId),
  ],
);

export const domainApplications = pgTable(
  'domain_applications',
  {
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    appItemId: uuid('app_item_id')
      .notNull()
      .references(() => cmdbItems.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.domainId, t.appItemId] })],
);

export const teamApplications = pgTable(
  'team_applications',
  {
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    appItemId: uuid('app_item_id')
      .notNull()
      .references(() => cmdbItems.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.appItemId] })],
);

export const cmdbSyncRuns = pgTable(
  'cmdb_sync_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    scope: text('scope').notNull(), // full | catalog | application | centreon
    targetId: text('target_id'),
    status: text('status').notNull(), // running | succeeded | failed
    itemCount: integer('item_count').notNull().default(0),
    detailsJson: jsonb('details_json').notNull().default({}),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('cmdb_sync_runs_scope_started_idx').on(t.scope, t.startedAt)],
);

export const centreonStatusCache = pgTable(
  'centreon_status_cache',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    hostId: integer('host_id').notNull(),
    hostName: text('host_name').notNull(),
    hostAlias: text('host_alias'),
    hostAddress: text('host_address'),
    hostStatus: text('host_status').notNull(),
    inDowntime: boolean('in_downtime').notNull().default(false),
    acknowledged: boolean('acknowledged').notNull().default(false),
    output: text('output'),
    servicesJson: jsonb('services_json').notNull().default([]),
    deepLink: text('deep_link'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('centreon_cache_host_id_idx').on(t.hostId),
    index('centreon_cache_host_name_idx').on(t.hostName),
  ],
);

export const environmentDiagrams = pgTable('environment_diagrams', {
  environmentItemId: uuid('environment_item_id')
    .primaryKey()
    .references(() => cmdbItems.id, { onDelete: 'cascade' }),
  hasLayoutSaved: boolean('has_layout_saved').notNull().default(false),
  monitoringOverrides: jsonb('monitoring_overrides').notNull().default({}),
  suppressedCmdbPoolSysIds: jsonb('suppressed_cmdb_pool_sys_ids')
    .$type<string[]>()
    .notNull()
    .default([]),
  lastCmdbSyncAt: timestamp('last_cmdb_sync_at', { withTimezone: true }),
  lastCentreonSyncAt: timestamp('last_centreon_sync_at', { withTimezone: true }),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const diagramRedundancyGroups = pgTable(
  'diagram_redundancy_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    environmentItemId: uuid('environment_item_id')
      .notNull()
      .references(() => cmdbItems.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    minHealthy: integer('min_healthy').notNull().default(1),
    color: text('color').notNull().default('#3b82f6'),
    positionX: doublePrecision('position_x'),
    positionY: doublePrecision('position_y'),
    width: doublePrecision('width'),
    height: doublePrecision('height'),
    cmdbPoolSysId: text('cmdb_pool_sys_id'),
    serviceChecks: jsonb('service_checks').$type<PoolServiceCheck[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('diagram_redundancy_groups_env_idx').on(t.environmentItemId)],
);

export const diagramNodes = pgTable(
  'diagram_nodes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    environmentItemId: uuid('environment_item_id')
      .notNull()
      .references(() => cmdbItems.id, { onDelete: 'cascade' }),
    nodeKey: text('node_key').notNull(),
    source: text('source').notNull().default('cmdb'), // cmdb | cmdb_third_party | external
    cmdbItemId: uuid('cmdb_item_id').references(() => cmdbItems.id, { onDelete: 'set null' }),
    label: text('label').notNull(),
    subtitle: text('subtitle'),
    description: text('description'),
    externalKind: text('external_kind'),
    customIconKey: text('custom_icon_key'),
    impact: text('impact').notNull().default('critical'), // critical | informational
    redundancyGroupId: uuid('redundancy_group_id').references(() => diagramRedundancyGroups.id, {
      onDelete: 'set null',
    }),
    redundancyGroupIds: jsonb('redundancy_group_ids').$type<string[]>().notNull().default([]),
    poolMembershipOverride: boolean('pool_membership_override'),
    positionX: doublePrecision('position_x').notNull().default(0),
    positionY: doublePrecision('position_y').notNull().default(0),
    parentNodeKey: text('parent_node_key'),
    isSharedOrNetwork: boolean('is_shared_or_network').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('diagram_nodes_env_key_idx').on(t.environmentItemId, t.nodeKey)],
);

export const componentCentreonBindings = pgTable(
  'component_centreon_bindings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    environmentItemId: uuid('environment_item_id')
      .notNull()
      .references(() => cmdbItems.id, { onDelete: 'cascade' }),
    nodeKey: text('node_key').notNull(),
    mode: text('mode').notNull().default('auto'), // auto | host | services | none
    hostId: integer('host_id'),
    hostName: text('host_name'),
    serviceIds: jsonb('service_ids').notNull().default([]),
    serviceNames: jsonb('service_names').notNull().default([]),
    checkTargets: jsonb('check_targets').notNull().default([]),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('centreon_binding_env_node_idx').on(t.environmentItemId, t.nodeKey)],
);

export const diagramEdges = pgTable(
  'diagram_edges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    environmentItemId: uuid('environment_item_id')
      .notNull()
      .references(() => cmdbItems.id, { onDelete: 'cascade' }),
    sourceNodeKey: text('source_node_key').notNull(),
    targetNodeKey: text('target_node_key').notNull(),
    label: text('label'),
    relationType: text('relation_type'),
    source: text('source').notNull().default('manual'), // cmdb | manual
    style: text('style').notNull().default('solid'),
  },
  (t) => [index('diagram_edges_env_idx').on(t.environmentItemId)],
);

export const diagramAnnotations = pgTable(
  'diagram_annotations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    environmentItemId: uuid('environment_item_id')
      .notNull()
      .references(() => cmdbItems.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // note | zone
    title: text('title'),
    content: text('content').notNull().default(''),
    color: text('color').notNull().default('#fef08a'),
    positionX: doublePrecision('position_x').notNull().default(0),
    positionY: doublePrecision('position_y').notNull().default(0),
    width: doublePrecision('width').notNull().default(240),
    height: doublePrecision('height').notNull().default(140),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('diagram_annotations_env_idx').on(t.environmentItemId)],
);

export const downtimeExecutions = pgTable(
  'downtime_executions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    environmentItemId: uuid('environment_item_id').references(() => cmdbItems.id, {
      onDelete: 'cascade',
    }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    mode: text('mode').notNull(), // chg | manual
    chgNumber: text('chg_number'),
    startTime: timestamp('start_time', { withTimezone: true }).notNull(),
    endTime: timestamp('end_time', { withTimezone: true }).notNull(),
    comment: text('comment').notNull(),
    targetsJson: jsonb('targets_json').notNull().default([]),
    safeguardRequired: boolean('safeguard_required').notNull().default(false),
    safeguardConfirmed: boolean('safeguard_confirmed').notNull().default(false),
    resolvedItOwnerEmail: text('resolved_it_owner_email'),
    notificationStatus: text('notification_status').notNull().default('skipped'),
    status: text('status').notNull().default('succeeded'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('downtime_executions_env_idx').on(t.environmentItemId, t.createdAt)],
);

export const dbSnapshots = pgTable(
  'db_snapshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    label: text('label').notNull(),
    trigger: text('trigger').notNull().default('manual'), // manual | scheduled | pre_import
    includeSecrets: boolean('include_secrets').notNull().default(false),
    sizeBytes: integer('size_bytes').notNull().default(0),
    rowCounts: jsonb('row_counts').notNull().default({}),
    payloadGzipBase64: text('payload_gzip_base64').notNull(),
    createdByEmail: text('created_by_email'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('db_snapshots_created_at_idx').on(t.createdAt)],
);

export const rateLimitCounters = pgTable('rate_limit_counters', {
  key: text('key').primaryKey(),
  hits: integer('hits').notNull(),
  resetAt: timestamp('reset_at', { withTimezone: true }).notNull(),
});
