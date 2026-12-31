import { z } from 'zod';
import {
  ApplicationDetailSchema,
  ApplicationSummarySchema,
  AuthUserSchema,
  CatalogFiltersSchema,
  ChangePolicyConfigSchema,
  ChangeRequestInfoSchema,
  DbSnapshotConfigSchema,
  DiagramHistoryResponseSchema,
  DiagramMonitoringOverridesSchema,
  DowntimeExecuteRequestSchema,
  DowntimePreviewResponseSchema,
  EnvironmentDiagramResponseSchema,
  UiBrandingConfigSchema,
  UpcomingChangeItemSchema,
} from '@snow-bam/shared';
import { ImpersonateSchema, LocalLoginSchema, PreferencesSchema } from '../routes/auth.routes.js';
import {
  CentreonBindingBodySchema,
  DiagramHistoryQuerySchema,
  ExternalComponentSchema,
  ThirdPartyCiSchema,
} from '../routes/diagram.routes.js';
import {
  CentreonSettingsBodySchema,
  ConnectorModeBodySchema,
  NotificationSettingsBodySchema,
  OidcSettingsBodySchema,
  ServiceNowSettingsBodySchema,
  TestNotificationSchema,
} from '../routes/admin/connectors.routes.js';
import { CreateSnapshotSchema } from '../routes/admin/database.routes.js';
import { SchedulerSettingsSchema } from '../routes/admin/system.routes.js';
import {
  AddDomainMemberSchema,
  AppItemBodySchema,
  CreateDomainSchema,
  UpdateDomainSchema,
} from '../routes/governance/domains.routes.js';
import {
  AddTeamMemberSchema,
  CreateTeamSchema,
  UpdateTeamSchema,
} from '../routes/governance/teams.routes.js';
import {
  InviteUserSchema,
  UpdateGlobalRoleSchema,
  UpdateUserStatusSchema,
} from '../routes/governance/users.routes.js';
import { SaveDiagramSchema } from '../services/diagram-save.service.js';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/**
 * - `public`: no session needed.
 * - `authenticated`: any signed-in user.
 * - `scoped`: signed-in user with a role on the domain, team, application or environment in the path.
 * - `global_admin`: GLOBAL_ADMIN only.
 */
export type ApiAccess = 'public' | 'authenticated' | 'scoped' | 'global_admin';

export const API_TAGS = [
  { name: 'Health', description: 'Container probes.' },
  { name: 'Auth', description: 'Sessions, OIDC sign-in, preferences and impersonation.' },
  { name: 'Applications', description: 'Business application catalog and CMDB search.' },
  { name: 'Diagram', description: 'Environment diagrams, Centreon bindings and health.' },
  { name: 'Downtime', description: 'Centreon downtimes under approved change requests.' },
  { name: 'Notifications', description: 'In-app notifications.' },
  { name: 'Governance', description: 'Domains, teams, members and users.' },
  { name: 'Admin settings', description: 'Connectors, policies and branding.' },
  { name: 'Admin database', description: 'Backups, snapshots and restores.' },
  { name: 'Admin system', description: 'Synchronization runs and audit logs.' },
  { name: 'Documentation', description: 'This document.' },
] as const;

export type ApiTag = (typeof API_TAGS)[number]['name'];

export interface ApiOperation {
  method: HttpMethod;
  /** Fastify path, with `:param` placeholders. */
  path: string;
  tag: ApiTag;
  summary: string;
  description?: string;
  access: ApiAccess;
  body?: z.ZodType;
  /** Raw (non-JSON) request bodies accepted in addition to JSON. */
  rawBodyTypes?: string[];
  query?: z.ZodObject;
  response?: z.ZodType;
  /** Content type of a non-JSON success response. */
  responseContentType?: string;
  /** Defaults to 200. */
  successStatus?: 201;
  /** Requests per minute and per client, when a route-specific limit applies. */
  rateLimitPerMinute?: number;
}

/** Schemas published once under `components/schemas` and referenced by name. */
export const NAMED_SCHEMAS = new Map<z.ZodType, string>([
  [ApplicationDetailSchema, 'ApplicationDetail'],
  [ApplicationSummarySchema, 'ApplicationSummary'],
  [AuthUserSchema, 'AuthUser'],
  [ChangePolicyConfigSchema, 'ChangePolicyConfig'],
  [ChangeRequestInfoSchema, 'ChangeRequestInfo'],
  [DbSnapshotConfigSchema, 'DbSnapshotConfig'],
  [DiagramMonitoringOverridesSchema, 'DiagramMonitoringOverrides'],
  [DowntimeExecuteRequestSchema, 'DowntimeExecuteRequest'],
  [DowntimePreviewResponseSchema, 'DowntimePreviewResponse'],
  [EnvironmentDiagramResponseSchema, 'EnvironmentDiagramResponse'],
  [UiBrandingConfigSchema, 'UiBrandingConfig'],
  [UpcomingChangeItemSchema, 'UpcomingChangeItem'],
  [SaveDiagramSchema, 'SaveDiagramRequest'],
  [CentreonSettingsBodySchema, 'CentreonSettingsRequest'],
  [ServiceNowSettingsBodySchema, 'ServiceNowSettingsRequest'],
  [AppItemBodySchema, 'AppItemRequest'],
]);

const Ok = z.object({ ok: z.literal(true) });
const BooleanFlag = z.enum(['true', 'false']).optional();
const Search = z.object({ q: z.string().optional().describe('Search text') });
const UserEnvelope = z.object({ user: AuthUserSchema.nullable() });
const DiagramResponse = EnvironmentDiagramResponseSchema;

export const API_OPERATIONS: ApiOperation[] = [
  // Health
  {
    method: 'get',
    path: '/healthz',
    tag: 'Health',
    summary: 'Liveness probe with build information',
    access: 'public',
    response: z.object({
      status: z.literal('ok'),
      service: z.string(),
      version: z.string(),
      gitSha: z.string(),
      buildDate: z.string(),
    }),
  },
  {
    method: 'get',
    path: '/readyz',
    tag: 'Health',
    summary: 'Readiness probe (database reachable)',
    description: 'Returns 503 when the database is down.',
    access: 'public',
    response: z.object({ status: z.literal('ready'), database: z.literal('up') }),
  },

  // Auth
  {
    method: 'get',
    path: '/api/v1/auth/providers',
    tag: 'Auth',
    summary: 'Sign-in methods available',
    access: 'public',
    response: z.object({ oidcEnabled: z.boolean(), breakGlassLocalEnabled: z.boolean() }),
  },
  {
    method: 'get',
    path: '/api/v1/auth/me',
    tag: 'Auth',
    summary: 'Current user, or null when signed out',
    access: 'public',
    response: UserEnvelope,
  },
  {
    method: 'post',
    path: '/api/v1/auth/login',
    tag: 'Auth',
    summary: 'Break-glass local sign-in',
    description: 'Sets the session cookie. Only available when local sign-in is enabled.',
    access: 'public',
    body: LocalLoginSchema,
    response: UserEnvelope,
    rateLimitPerMinute: 25,
  },
  {
    method: 'post',
    path: '/api/v1/auth/logout',
    tag: 'Auth',
    summary: 'Sign out and clear the session cookie',
    access: 'public',
    response: Ok,
  },
  {
    method: 'patch',
    path: '/api/v1/auth/preferences',
    tag: 'Auth',
    summary: 'Update the language and theme of the current user',
    access: 'authenticated',
    body: PreferencesSchema,
  },
  {
    method: 'get',
    path: '/api/v1/auth/impersonate/candidates',
    tag: 'Auth',
    summary: 'Users a global admin can impersonate',
    access: 'global_admin',
  },
  {
    method: 'post',
    path: '/api/v1/auth/impersonate',
    tag: 'Auth',
    summary: 'Start impersonating a user',
    access: 'global_admin',
    body: ImpersonateSchema,
    rateLimitPerMinute: 20,
  },
  {
    method: 'post',
    path: '/api/v1/auth/impersonate/stop',
    tag: 'Auth',
    summary: 'Stop impersonating and return to the admin session',
    access: 'authenticated',
    rateLimitPerMinute: 20,
  },
  {
    method: 'get',
    path: '/api/v1/auth/oidc/login',
    tag: 'Auth',
    summary: 'Redirect to the OIDC provider',
    access: 'public',
    query: z.object({ redirect: z.string().optional().describe('Relative path to return to') }),
  },
  {
    method: 'get',
    path: '/api/v1/auth/oidc/callback',
    tag: 'Auth',
    summary: 'OIDC authorization-code callback',
    description: 'Creates the session, then redirects to the application.',
    access: 'public',
  },

  // Applications
  {
    method: 'get',
    path: '/api/v1/applications',
    tag: 'Applications',
    summary: 'Business application catalog visible to the user',
    access: 'authenticated',
    query: CatalogFiltersSchema,
    response: z.object({
      applications: z.array(ApplicationSummarySchema),
      facets: z.looseObject({}).describe('Filter values available in the catalog'),
    }),
  },
  {
    method: 'get',
    path: '/api/v1/applications/:id',
    tag: 'Applications',
    summary: 'Business application detail with environments',
    access: 'scoped',
    response: ApplicationDetailSchema,
  },
  {
    method: 'post',
    path: '/api/v1/applications/:id/sync',
    tag: 'Applications',
    summary: 'Resynchronize one application from ServiceNow and Centreon',
    access: 'scoped',
    response: z.object({ ok: z.literal(true), itemCount: z.number(), centreonCount: z.number() }),
  },
  {
    method: 'get',
    path: '/api/v1/cmdb/search',
    tag: 'Applications',
    summary: 'Search CMDB configuration items',
    access: 'authenticated',
    query: Search,
  },

  // Diagram
  {
    method: 'get',
    path: '/api/v1/environments/:envId/diagram',
    tag: 'Diagram',
    summary: 'Environment diagram with health',
    access: 'scoped',
    query: z.object({ previewReset: BooleanFlag, resetCentreonBindings: BooleanFlag }),
    response: DiagramResponse,
  },
  {
    method: 'get',
    path: '/api/v1/environments/:envId/diagram/history',
    tag: 'Diagram',
    summary: 'Modification history of an environment diagram (editors only)',
    access: 'scoped',
    query: DiagramHistoryQuerySchema,
    response: DiagramHistoryResponseSchema,
  },
  {
    method: 'put',
    path: '/api/v1/environments/:envId/diagram',
    tag: 'Diagram',
    summary: 'Save the diagram layout, groups and monitoring overrides',
    access: 'scoped',
    body: SaveDiagramSchema,
    response: DiagramResponse,
  },
  {
    method: 'post',
    path: '/api/v1/environments/:envId/diagram/monitoring/preview',
    tag: 'Diagram',
    summary: 'Preview the Centreon bindings produced by monitoring overrides',
    access: 'scoped',
    body: DiagramMonitoringOverridesSchema,
  },
  {
    method: 'post',
    path: '/api/v1/environments/:envId/diagram/third-party-ci',
    tag: 'Diagram',
    summary: 'Add a CMDB item from outside the application',
    access: 'scoped',
    body: ThirdPartyCiSchema,
    response: DiagramResponse,
  },
  {
    method: 'post',
    path: '/api/v1/environments/:envId/diagram/external',
    tag: 'Diagram',
    summary: 'Add an external component',
    access: 'scoped',
    body: ExternalComponentSchema,
    response: DiagramResponse,
  },
  {
    method: 'put',
    path: '/api/v1/environments/:envId/diagram/nodes/:nodeKey/binding',
    tag: 'Diagram',
    summary: 'Set or clear the Centreon binding of a node',
    access: 'scoped',
    body: CentreonBindingBodySchema,
    response: DiagramResponse,
  },
  {
    method: 'delete',
    path: '/api/v1/environments/:envId/diagram/nodes/:nodeKey',
    tag: 'Diagram',
    summary: 'Remove a manually added node',
    access: 'scoped',
    response: DiagramResponse,
  },
  {
    method: 'post',
    path: '/api/v1/environments/:envId/diagram/refresh-centreon',
    tag: 'Diagram',
    summary: 'Refresh live Centreon statuses for the environment',
    access: 'scoped',
    response: DiagramResponse,
  },
  {
    method: 'get',
    path: '/api/v1/centreon/search',
    tag: 'Diagram',
    summary: 'Search Centreon hosts',
    access: 'authenticated',
    query: Search,
  },

  // Downtime
  {
    method: 'get',
    path: '/api/v1/downtimes/environments',
    tag: 'Downtime',
    summary: 'Environments the user can schedule a downtime on',
    access: 'authenticated',
    query: Search,
  },
  {
    method: 'get',
    path: '/api/v1/downtimes/centreon-hosts',
    tag: 'Downtime',
    summary: 'Search Centreon hosts for a host-level downtime',
    access: 'authenticated',
    query: z.object({ q: z.string().optional(), limit: z.string().optional() }),
  },
  {
    method: 'get',
    path: '/api/v1/downtimes/changes/upcoming',
    tag: 'Downtime',
    summary: 'Upcoming approved changes with their resolved environments',
    access: 'authenticated',
    response: z.object({
      changes: z.array(UpcomingChangeItemSchema),
      error: z.string().nullable().describe('ServiceNow error, when the list could not be read'),
      requireApprovedChg: z.boolean(),
    }),
  },
  {
    method: 'get',
    path: '/api/v1/downtimes/chg/:number',
    tag: 'Downtime',
    summary: 'ServiceNow change request by number',
    access: 'authenticated',
    response: ChangeRequestInfoSchema,
  },
  {
    method: 'get',
    path: '/api/v1/downtimes/environments/:envId/preview',
    tag: 'Downtime',
    summary: 'Centreon targets that a downtime on the environment would cover',
    access: 'scoped',
    response: DowntimePreviewResponseSchema,
  },
  {
    method: 'post',
    path: '/api/v1/downtimes/execute',
    tag: 'Downtime',
    summary: 'Schedule Centreon downtimes under an approved change',
    access: 'authenticated',
    body: DowntimeExecuteRequestSchema,
    rateLimitPerMinute: 20,
  },
  {
    method: 'get',
    path: '/api/v1/downtimes/history',
    tag: 'Downtime',
    summary: 'Downtimes visible to the user',
    access: 'authenticated',
  },

  // Notifications
  {
    method: 'get',
    path: '/api/v1/notifications',
    tag: 'Notifications',
    summary: 'In-app notifications of the current user',
    access: 'authenticated',
  },
  {
    method: 'post',
    path: '/api/v1/notifications/:id/read',
    tag: 'Notifications',
    summary: 'Mark a notification as read',
    access: 'authenticated',
    response: Ok,
  },
  {
    method: 'post',
    path: '/api/v1/notifications/read-all',
    tag: 'Notifications',
    summary: 'Mark all notifications as read',
    access: 'authenticated',
    response: Ok,
  },

  // Governance
  {
    method: 'get',
    path: '/api/v1/domains',
    tag: 'Governance',
    summary: 'Domains visible to the user',
    access: 'authenticated',
    query: z.object({
      page: z.coerce.number().int().min(1).optional(),
      pageSize: z.coerce.number().int().min(1).max(200).optional(),
    }),
  },
  {
    method: 'get',
    path: '/api/v1/governance/overview',
    tag: 'Governance',
    summary: 'Domains, teams, members and users the user can manage',
    access: 'authenticated',
  },
  {
    method: 'post',
    path: '/api/v1/governance/domains',
    tag: 'Governance',
    summary: 'Create a domain',
    access: 'global_admin',
    body: CreateDomainSchema,
    successStatus: 201,
  },
  {
    method: 'patch',
    path: '/api/v1/governance/domains/:domainId',
    tag: 'Governance',
    summary: 'Update a domain',
    access: 'global_admin',
    body: UpdateDomainSchema,
  },
  {
    method: 'delete',
    path: '/api/v1/governance/domains/:domainId',
    tag: 'Governance',
    summary: 'Delete a domain',
    access: 'global_admin',
  },
  {
    method: 'post',
    path: '/api/v1/governance/domains/:domainId/sync-apps-from-filter',
    tag: 'Governance',
    summary: 'Assign the applications matching the domain IT filter',
    access: 'scoped',
  },
  {
    method: 'post',
    path: '/api/v1/governance/domains/:domainId/members',
    tag: 'Governance',
    summary: 'Add or update a domain member',
    description: 'Granting DOMAIN_ADMIN requires a global admin.',
    access: 'scoped',
    body: AddDomainMemberSchema,
  },
  {
    method: 'delete',
    path: '/api/v1/governance/domains/:domainId/members/:userId',
    tag: 'Governance',
    summary: 'Remove a domain member',
    access: 'scoped',
  },
  {
    method: 'post',
    path: '/api/v1/governance/domains/:domainId/apps',
    tag: 'Governance',
    summary: 'Assign an application to a domain',
    access: 'scoped',
    body: AppItemBodySchema,
  },
  {
    method: 'delete',
    path: '/api/v1/governance/domains/:domainId/apps/:appItemId',
    tag: 'Governance',
    summary: 'Unassign an application from a domain',
    access: 'scoped',
  },
  {
    method: 'post',
    path: '/api/v1/governance/domains/:domainId/teams',
    tag: 'Governance',
    summary: 'Create a team in a domain',
    access: 'scoped',
    body: CreateTeamSchema,
    successStatus: 201,
  },
  {
    method: 'patch',
    path: '/api/v1/governance/teams/:teamId',
    tag: 'Governance',
    summary: 'Update a team',
    access: 'scoped',
    body: UpdateTeamSchema,
  },
  {
    method: 'delete',
    path: '/api/v1/governance/teams/:teamId',
    tag: 'Governance',
    summary: 'Delete a team',
    access: 'scoped',
  },
  {
    method: 'post',
    path: '/api/v1/governance/teams/:teamId/sync-apps-from-filter',
    tag: 'Governance',
    summary: 'Assign the applications matching the team managed-by-group filters',
    access: 'scoped',
  },
  {
    method: 'post',
    path: '/api/v1/governance/teams/:teamId/members',
    tag: 'Governance',
    summary: 'Add or update a team member',
    access: 'scoped',
    body: AddTeamMemberSchema,
  },
  {
    method: 'delete',
    path: '/api/v1/governance/teams/:teamId/members/:userId',
    tag: 'Governance',
    summary: 'Remove a team member',
    access: 'scoped',
  },
  {
    method: 'post',
    path: '/api/v1/governance/teams/:teamId/apps',
    tag: 'Governance',
    summary: 'Assign an application to a team',
    access: 'scoped',
    body: AppItemBodySchema,
  },
  {
    method: 'delete',
    path: '/api/v1/governance/teams/:teamId/apps/:appItemId',
    tag: 'Governance',
    summary: 'Unassign an application from a team',
    access: 'scoped',
  },
  {
    method: 'put',
    path: '/api/v1/governance/users/:userId/global-role',
    tag: 'Governance',
    summary: 'Grant or revoke a global role',
    access: 'global_admin',
    body: UpdateGlobalRoleSchema,
  },
  {
    method: 'post',
    path: '/api/v1/governance/users/invite',
    tag: 'Governance',
    summary: 'Pre-provision a user before their first sign-in',
    access: 'global_admin',
    body: InviteUserSchema,
  },
  {
    method: 'patch',
    path: '/api/v1/governance/users/:userId/status',
    tag: 'Governance',
    summary: 'Enable or disable a user',
    access: 'global_admin',
    body: UpdateUserStatusSchema,
  },
  {
    method: 'delete',
    path: '/api/v1/governance/users/:userId',
    tag: 'Governance',
    summary: 'Delete a user',
    access: 'global_admin',
  },

  // Admin settings
  {
    method: 'get',
    path: '/api/v1/branding',
    tag: 'Admin settings',
    summary: 'Public branding (title, colors, logo)',
    access: 'public',
    response: UiBrandingConfigSchema,
  },
  {
    method: 'get',
    path: '/api/v1/admin/settings',
    tag: 'Admin settings',
    summary: 'All settings, with secrets masked',
    access: 'global_admin',
  },
  {
    method: 'put',
    path: '/api/v1/admin/settings/connector-mode',
    tag: 'Admin settings',
    summary: 'Switch connectors between mock and live',
    access: 'global_admin',
    body: ConnectorModeBodySchema,
  },
  {
    method: 'put',
    path: '/api/v1/admin/settings/servicenow',
    tag: 'Admin settings',
    summary: 'Update the ServiceNow connector and CMDB schema',
    access: 'global_admin',
    body: ServiceNowSettingsBodySchema,
  },
  {
    method: 'put',
    path: '/api/v1/admin/settings/centreon',
    tag: 'Admin settings',
    summary: 'Update the Centreon connector and monitoring rules',
    access: 'global_admin',
    body: CentreonSettingsBodySchema,
  },
  {
    method: 'put',
    path: '/api/v1/admin/settings/oidc',
    tag: 'Admin settings',
    summary: 'Update the OIDC provider',
    access: 'global_admin',
    body: OidcSettingsBodySchema,
  },
  {
    method: 'put',
    path: '/api/v1/admin/settings/notifications',
    tag: 'Admin settings',
    summary: 'Update e-mail and Teams notifications',
    access: 'global_admin',
    body: NotificationSettingsBodySchema,
  },
  {
    method: 'put',
    path: '/api/v1/admin/settings/change-policy',
    tag: 'Admin settings',
    summary: 'Update the change-request policy for downtimes',
    access: 'global_admin',
    body: ChangePolicyConfigSchema,
  },
  {
    method: 'put',
    path: '/api/v1/admin/settings/scheduler',
    tag: 'Admin settings',
    summary: 'Update the automatic synchronization schedule',
    access: 'global_admin',
    body: SchedulerSettingsSchema,
  },
  {
    method: 'put',
    path: '/api/v1/admin/settings/branding',
    tag: 'Admin settings',
    summary: 'Update the branding',
    access: 'global_admin',
    body: UiBrandingConfigSchema,
  },
  {
    method: 'put',
    path: '/api/v1/admin/settings/db-snapshots',
    tag: 'Admin settings',
    summary: 'Update the scheduled snapshot policy',
    access: 'global_admin',
    body: DbSnapshotConfigSchema,
  },
  {
    method: 'post',
    path: '/api/v1/admin/test/servicenow',
    tag: 'Admin settings',
    summary: 'Test the ServiceNow connection',
    access: 'global_admin',
    rateLimitPerMinute: 20,
  },
  {
    method: 'post',
    path: '/api/v1/admin/test/centreon',
    tag: 'Admin settings',
    summary: 'Test the Centreon connection',
    access: 'global_admin',
    rateLimitPerMinute: 20,
  },
  {
    method: 'post',
    path: '/api/v1/admin/test/oidc',
    tag: 'Admin settings',
    summary: 'Test the OIDC discovery document',
    access: 'global_admin',
    rateLimitPerMinute: 20,
  },
  {
    method: 'post',
    path: '/api/v1/admin/test/notification',
    tag: 'Admin settings',
    summary: 'Send a test notification',
    access: 'global_admin',
    body: TestNotificationSchema,
    rateLimitPerMinute: 20,
  },

  // Admin database
  {
    method: 'get',
    path: '/api/v1/admin/db/export',
    tag: 'Admin database',
    summary: 'Download a gzip JSON backup',
    access: 'global_admin',
    query: z.object({
      includeSecrets: BooleanFlag.describe('Include the encrypted connector secrets'),
    }),
    responseContentType: 'application/gzip',
  },
  {
    method: 'post',
    path: '/api/v1/admin/db/import/preview',
    tag: 'Admin database',
    summary: 'Preview the contents of a backup before restoring it',
    description: 'Accepts the backup as JSON or as the gzip file, up to 50 MB.',
    access: 'global_admin',
    rawBodyTypes: ['application/gzip', 'application/octet-stream'],
    rateLimitPerMinute: 20,
  },
  {
    method: 'post',
    path: '/api/v1/admin/db/import',
    tag: 'Admin database',
    summary: 'Restore a backup (replaces all data)',
    description: 'Accepts the backup as JSON or as the gzip file, up to 50 MB.',
    access: 'global_admin',
    rawBodyTypes: ['application/gzip', 'application/octet-stream'],
    rateLimitPerMinute: 10,
  },
  {
    method: 'get',
    path: '/api/v1/admin/db/snapshots',
    tag: 'Admin database',
    summary: 'List the stored snapshots',
    access: 'global_admin',
  },
  {
    method: 'post',
    path: '/api/v1/admin/db/snapshots',
    tag: 'Admin database',
    summary: 'Create a snapshot now',
    access: 'global_admin',
    body: CreateSnapshotSchema,
    successStatus: 201,
  },
  {
    method: 'get',
    path: '/api/v1/admin/db/snapshots/:id/download',
    tag: 'Admin database',
    summary: 'Download a snapshot',
    access: 'global_admin',
    responseContentType: 'application/gzip',
  },
  {
    method: 'get',
    path: '/api/v1/admin/db/snapshots/:id/preview',
    tag: 'Admin database',
    summary: 'Preview the contents of a snapshot',
    access: 'global_admin',
    rateLimitPerMinute: 20,
  },
  {
    method: 'post',
    path: '/api/v1/admin/db/snapshots/:id/restore',
    tag: 'Admin database',
    summary: 'Restore a snapshot (replaces all data)',
    access: 'global_admin',
    rateLimitPerMinute: 10,
  },
  {
    method: 'delete',
    path: '/api/v1/admin/db/snapshots/:id',
    tag: 'Admin database',
    summary: 'Delete a snapshot',
    access: 'global_admin',
  },
  {
    method: 'get',
    path: '/api/v1/admin/db/offsite-snapshots',
    tag: 'Admin database',
    summary: 'List off-site snapshots stored in Azure Blob Storage',
    access: 'global_admin',
  },
  {
    method: 'get',
    path: '/api/v1/admin/db/offsite-snapshots/:blobName/preview',
    tag: 'Admin database',
    summary: 'Preview the contents of an off-site Azure Blob snapshot',
    access: 'global_admin',
    rateLimitPerMinute: 20,
  },
  {
    method: 'post',
    path: '/api/v1/admin/db/offsite-snapshots/:blobName/restore',
    tag: 'Admin database',
    summary: 'Restore an off-site Azure Blob snapshot (replaces all data)',
    access: 'global_admin',
    rateLimitPerMinute: 10,
  },

  // Admin system
  {
    method: 'get',
    path: '/api/v1/admin/system',
    tag: 'Admin system',
    summary: 'Version, scheduler state and runtime information',
    access: 'global_admin',
  },
  {
    method: 'post',
    path: '/api/v1/admin/sync/catalog',
    tag: 'Admin system',
    summary: 'Start a full catalog synchronization',
    access: 'global_admin',
    query: z.object({ wait: BooleanFlag.describe('Wait for the run to finish') }),
  },
  {
    method: 'get',
    path: '/api/v1/admin/sync/latest',
    tag: 'Admin system',
    summary: 'Latest synchronization run',
    access: 'global_admin',
  },
  {
    method: 'get',
    path: '/api/v1/admin/sync/runs',
    tag: 'Admin system',
    summary: 'Recent synchronization runs',
    access: 'global_admin',
  },
  {
    method: 'get',
    path: '/api/v1/admin/sync/runs/:runId',
    tag: 'Admin system',
    summary: 'One synchronization run',
    access: 'global_admin',
  },
  {
    method: 'get',
    path: '/api/v1/admin/audit-logs',
    tag: 'Admin system',
    summary: 'Recent audit log entries',
    access: 'global_admin',
  },

  // Documentation
  {
    method: 'get',
    path: '/api/v1/openapi.json',
    tag: 'Documentation',
    summary: 'This OpenAPI document',
    access: 'global_admin',
  },
];
