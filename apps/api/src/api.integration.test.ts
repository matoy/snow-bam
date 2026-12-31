import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { closeDb, getDb } from './db/client.js';
import { ensureBootstrapAdmin, runMigrations } from './db/migrate.js';
import { syncCatalogAndGraphs, syncCentreonCache } from './services/sync.service.js';
import { resetEnvCache } from './config.js';
import { auditLogs, centreonStatusCache, cmdbItems, cmdbRelations, users } from './db/schema.js';
import { desc, eq, sql } from 'drizzle-orm';
import { EnvironmentDiagramResponseSchema, formatMaskedSecretPreview } from '@snow-bam/shared';
import { hashPassword } from './security/crypto.js';
import {
  computeEnvironmentsHealthBatch,
  invalidateHealthSummaryCache,
} from './services/diagram/health-batch.js';

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)('API & PostgreSQL Integration Tests', () => {
  let app: FastifyInstance;
  let adminCookie = '';

  beforeAll(async () => {
    process.env.APP_ENCRYPTION_KEY =
      process.env.APP_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.SESSION_SECRET =
      process.env.SESSION_SECRET ?? 'integration-test-session-secret-min-32-chars!!';
    process.env.APP_BASE_URL = 'http://localhost:8080';
    process.env.BOOTSTRAP_ADMIN_EMAIL = 'admin@example.com';
    process.env.BOOTSTRAP_ADMIN_PASSWORD = 'AdminPassword123!';
    process.env.DEFAULT_CONNECTOR_MODE = 'mock';
    process.env.SERVE_STATIC = 'false';
    process.env.LOG_LEVEL = 'silent';
    resetEnvCache();

    await runMigrations();
    // Reset mutable tables so the integration suite is cleanly repeatable on the same database
    await getDb().execute(sql`
      TRUNCATE TABLE
        rate_limit_counters,
        notifications,
        audit_logs,
        db_snapshots,
        downtime_executions,
        diagram_annotations,
        diagram_edges,
        component_centreon_bindings,
        diagram_nodes,
        diagram_redundancy_groups,
        environment_diagrams,
        team_applications,
        domain_applications,
        cmdb_relations,
        cmdb_items,
        cmdb_sync_runs,
        centreon_status_cache,
        team_memberships,
        domain_memberships,
        teams,
        domains,
        oidc_auth_states,
        user_sessions,
        app_settings,
        users
      RESTART IDENTITY CASCADE
    `);
    invalidateHealthSummaryCache();
    await ensureBootstrapAdmin();
    await syncCatalogAndGraphs(true);
    await syncCentreonCache();
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    if (app) await app.close();
    await closeDb();
  });

  it('serves /healthz and /readyz with Postgres online', async () => {
    const h = await app.inject({ method: 'GET', url: '/healthz' });
    expect(h.statusCode).toBe(200);
    const r = await app.inject({ method: 'GET', url: '/readyz' });
    expect(r.statusCode).toBe(200);
  });

  it('rejects unauthenticated access to protected endpoints', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/applications' });
    expect(res.statusCode).toBe(401);
    const adminRes = await app.inject({ method: 'GET', url: '/api/v1/admin/settings' });
    expect(adminRes.statusCode).toBe(401);
  });

  it('logs in bootstrap Global Admin and returns masked secrets only', async () => {
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@example.com', password: 'AdminPassword123!' },
    });
    expect(login.statusCode).toBe(200);
    const setCookie = login.headers['set-cookie'];
    adminCookie = Array.isArray(setCookie)
      ? setCookie[0]!.split(';')[0]!
      : String(setCookie).split(';')[0]!;

    // Store a real secret via Admin API
    const save = await app.inject({
      method: 'PUT',
      url: '/api/v1/admin/settings/centreon',
      headers: { cookie: adminCookie },
      payload: {
        config: {
          baseUrl: 'https://centreon.example.com',
          apiVersion: 'v26.10',
          authMode: 'api_token',
          username: '',
          pollingIntervalSeconds: 60,
          verifyTls: true,
          deepLinkTemplate: '{baseUrl}/centreon/monitoring/resources',
          autoMatch: {
            enabled: true,
            sourceFields: ['fqdn', 'name', 'ip_address'],
            targetFields: ['name', 'alias', 'address'],
            caseInsensitive: true,
            stripFqdnDomain: true,
          },
          downtimeSuppressesCritical: false,
        },
        secrets: { apiToken: 'TOP-SECRET-CENTREON-TOKEN' },
      },
    });
    expect(save.statusCode).toBe(200);
    const bodyText = save.body;
    expect(bodyText).not.toContain('TOP-SECRET-CENTREON-TOKEN');
    const json = save.json();
    expect(json.centreon.secrets.apiToken.hasValue).toBe(true);
    expect(json.centreon.secrets.apiToken.masked).toBe(
      formatMaskedSecretPreview('TOP-SECRET-CENTREON-TOKEN'),
    );
  });

  it('filters catalog by u_it_domain & u_business_criticality and computes HA degraded WARNING mode', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications?itDomain=Digital&businessCriticality=1+-+Critical',
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
    const data = res.json();
    const ecom = data.applications.find((a: { sysId: string }) => a.sysId === 'ba-ecommerce-001');
    expect(ecom).toBeDefined();
    const prodEnv = ecom.environments.find((e: { sysId: string }) => e.sysId === 'bs-ecom-prod');
    // web-front-01 is CRITICAL, web-front-02 is OK inside HA Redundancy Pool => WARNING degraded mode!
    expect(prodEnv.healthStatus).toBe('WARNING');
    expect(prodEnv.degraded).toBe(true);

    // Multi-select filter supports repeated query parameters (OR within a filter)
    const multiRes = await app.inject({
      method: 'GET',
      url: '/api/v1/applications?itDomain=Digital&itDomain=Finance',
      headers: { cookie: adminCookie },
    });
    expect(multiRes.statusCode).toBe(200);
    const multiData = multiRes.json();
    const multiIds = new Set(multiData.applications.map((a: { sysId: string }) => a.sysId));
    expect(multiIds.has('ba-ecommerce-001')).toBe(true);
    expect(multiIds.has('ba-finance-003')).toBe(true);
    expect(multiIds.has('ba-erp-002')).toBe(false);

    // Facets never include "false" / empty criticality values
    expect(multiData.facets.businessCriticalities).not.toContain('false');
    expect(multiData.facets.businessCriticalities).not.toContain('False');
  });

  it('pre-provisions a user by email as INVITED via governance API', async () => {
    const gov = await app.inject({
      method: 'GET',
      url: '/api/v1/governance/overview',
      headers: { cookie: adminCookie },
    });
    const teamId = gov.json().teams[0].id as string;

    const add = await app.inject({
      method: 'POST',
      url: `/api/v1/governance/teams/${teamId}/members`,
      headers: { cookie: adminCookie },
      payload: { email: 'new.colleague@example.com', role: 'TEAM_VIEWER' },
    });
    expect(add.statusCode).toBe(200);
    expect(add.json().user.status).toBe('INVITED');

    const [row] = await getDb()
      .select()
      .from(users)
      .where(eq(users.email, 'new.colleague@example.com'))
      .limit(1);
    expect(row?.status).toBe('INVITED');
  });

  it('enforces CHG approval & safeguard confirmation for downtime scheduling', async () => {
    const envsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/downtimes/environments',
      headers: { cookie: adminCookie },
    });
    expect(envsRes.statusCode).toBe(200);
    const ecomProd = envsRes.json().find((e: { sysId: string }) => e.sysId === 'bs-ecom-prod');
    expect(ecomProd).toBeDefined();

    // Reject unapproved CHG
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/downtimes/execute',
      headers: { cookie: adminCookie },
      payload: {
        environmentId: ecomProd.id,
        mode: 'chg',
        chgNumber: 'CHG0099999',
        startTime: new Date().toISOString(),
        endTime: new Date(Date.now() + 3600_000).toISOString(),
        comment: 'Attempt unapproved change',
        selectedNodeKeys: ['ci-web-ecom-01'],
        ownerCoordinationConfirmed: true,
      },
    });
    expect(bad.statusCode).toBe(400);

    // Succeed approved CHG
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/downtimes/execute',
      headers: { cookie: adminCookie },
      payload: {
        environmentId: ecomProd.id,
        mode: 'chg',
        chgNumber: 'CHG0012345',
        startTime: new Date().toISOString(),
        endTime: new Date(Date.now() + 3600_000).toISOString(),
        comment: 'Planned security patching',
        selectedNodeKeys: ['ci-web-ecom-01'],
        ownerCoordinationConfirmed: true,
      },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().appliedCount).toBe(1);
  });

  it('enforces notification master disable, IT owner level/field, and notifyTeamEditors exclusion', async () => {
    // Configure notifications disabled + business_service lookup + custom field + notifyTeamEditors: false
    const saveDisabled = await app.inject({
      method: 'PUT',
      url: '/api/v1/admin/settings/notifications',
      headers: { cookie: adminCookie },
      payload: {
        config: {
          enabled: false,
          inAppEnabled: true,
          ownerLookupLevel: 'business_service',
          ownerSnowField: 'u_it_owner',
          notifySnowItOwner: true,
          notifyDomainManagers: false,
          notifyTeamManagers: true,
          notifyTeamEditors: false,
          extraStaticRecipients: [],
          smtp: {
            enabled: false,
            host: '',
            port: 587,
            secure: false,
            username: '',
            fromAddress: 'noreply@snow-bam.local',
          },
          graphApiM365: { enabled: false, tenantId: '', clientId: '', senderUpn: '' },
          webhook: { enabled: false, url: '', format: 'generic' },
        },
        secrets: {},
      },
    });
    expect(saveDisabled.statusCode).toBe(200);
    const savedNotif = saveDisabled.json().notifications.config;
    expect(savedNotif.enabled).toBe(false);
    expect(savedNotif.ownerLookupLevel).toBe('business_service');
    expect(savedNotif.ownerSnowField).toBe('u_it_owner');
    expect(savedNotif.notifyTeamEditors).toBe(false);

    const envsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/downtimes/environments',
      headers: { cookie: adminCookie },
    });
    const ecomPreprod = envsRes
      .json()
      .find((e: { sysId: string }) => e.sysId === 'bs-ecom-preprod');
    expect(ecomPreprod).toBeDefined();

    // Preview should show notifications disabled and IT Owner resolved from business_service (emma.lopez@example.com)
    const previewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/downtimes/environments/${ecomPreprod.id}/preview`,
      headers: { cookie: adminCookie },
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = previewRes.json();
    expect(preview.ownerCoordination.notificationsEnabled).toBe(false);
    expect(preview.ownerCoordination.willNotifyCount).toBe(0);
    expect(preview.ownerCoordination.resolvedFromLevel).toBe('business_service');
    expect(preview.ownerCoordination.resolvedFromField).toBe('u_it_owner');
    expect(preview.ownerCoordination.resolvedItOwnerEmail).toBe('emma.lopez@example.com');

    // Executing downtime while notifications disabled reports notificationStatus === 'disabled'
    const execRes = await app.inject({
      method: 'POST',
      url: '/api/v1/downtimes/execute',
      headers: { cookie: adminCookie },
      payload: {
        environmentId: ecomPreprod.id,
        mode: 'chg',
        chgNumber: 'CHG0012345',
        startTime: new Date().toISOString(),
        endTime: new Date(Date.now() + 3600_000).toISOString(),
        comment: 'Preprod patch with notifications off',
        selectedNodeKeys: ['ci-web-ecom-preprod'],
        ownerCoordinationConfirmed: true,
      },
    });
    expect(execRes.statusCode).toBe(200);
    expect(execRes.json().notificationStatus).toBe('disabled');
  });

  it('enforces App Owner coordination safeguard for non-editor (TEAM_VIEWER / GLOBAL_READER)', async () => {
    const db = getDb();
    const readerEmail = 'reader.safeguard@example.com';
    const readerPassword = 'ReaderPassword123!';
    await db
      .insert(users)
      .values({
        email: readerEmail,
        displayName: 'Global Reader Test',
        status: 'ACTIVE',
        globalRole: 'GLOBAL_READER',
        isLocalAccount: true,
        passwordHash: await hashPassword(readerPassword),
      })
      .onConflictDoNothing();

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: readerEmail, password: readerPassword },
    });
    expect(loginRes.statusCode).toBe(200);
    const setCookie = loginRes.headers['set-cookie'];
    const readerCookie = Array.isArray(setCookie)
      ? setCookie[0]!.split(';')[0]!
      : String(setCookie).split(';')[0]!;

    const envsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/downtimes/environments',
      headers: { cookie: readerCookie },
    });
    const ecomProd = envsRes.json().find((e: { sysId: string }) => e.sysId === 'bs-ecom-prod');
    expect(ecomProd).toBeDefined();

    // Preview must flag safeguard required and forbid manual window
    const previewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/downtimes/environments/${ecomProd.id}/preview`,
      headers: { cookie: readerCookie },
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json().ownerCoordination.requiresSafeguard).toBe(true);
    expect(previewRes.json().manualWindowAllowed).toBe(false);

    // Must REJECT when ownerCoordinationConfirmed is false
    const rejected = await app.inject({
      method: 'POST',
      url: '/api/v1/downtimes/execute',
      headers: { cookie: readerCookie },
      payload: {
        environmentId: ecomProd.id,
        mode: 'chg',
        chgNumber: 'CHG0012345',
        startTime: new Date().toISOString(),
        endTime: new Date(Date.now() + 3600_000).toISOString(),
        comment: 'Reader attempt without confirmation',
        selectedNodeKeys: ['ci-web-ecom-01'],
        ownerCoordinationConfirmed: false,
      },
    });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().error).toMatch(/coordination confirmation/i);

    // Must SUCCEED when ownerCoordinationConfirmed is true
    const allowed = await app.inject({
      method: 'POST',
      url: '/api/v1/downtimes/execute',
      headers: { cookie: readerCookie },
      payload: {
        environmentId: ecomProd.id,
        mode: 'chg',
        chgNumber: 'CHG0012345',
        startTime: new Date().toISOString(),
        endTime: new Date(Date.now() + 3600_000).toISOString(),
        comment: 'Reader coordinated approved change',
        selectedNodeKeys: ['ci-web-ecom-01'],
        ownerCoordinationConfirmed: true,
      },
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json().appliedCount).toBe(1);
  });

  it('renames a domain, updates a team, exposes directoryUsers, and serves /api/v1/domains', async () => {
    const createDom = await app.inject({
      method: 'POST',
      url: '/api/v1/governance/domains',
      headers: { cookie: adminCookie },
      payload: { name: 'Temp Domain Alpha', description: 'Initial desc' },
    });
    expect(createDom.statusCode).toBe(201);
    const domainId = createDom.json().id as string;

    const patchDom = await app.inject({
      method: 'PATCH',
      url: `/api/v1/governance/domains/${domainId}`,
      headers: { cookie: adminCookie },
      payload: {
        name: 'Temp Domain Renamed',
        description: 'Updated desc',
        snowItDomainFilter: 'TempIT',
      },
    });
    expect(patchDom.statusCode).toBe(200);
    expect(patchDom.json().name).toBe('Temp Domain Renamed');
    expect(patchDom.json().snowItDomainFilter).toBe('TempIT');

    const createTeam = await app.inject({
      method: 'POST',
      url: `/api/v1/governance/domains/${domainId}/teams`,
      headers: { cookie: adminCookie },
      payload: { name: 'Temp Squad' },
    });
    expect(createTeam.statusCode).toBe(201);
    const teamId = createTeam.json().id as string;

    const patchTeam = await app.inject({
      method: 'PATCH',
      url: `/api/v1/governance/teams/${teamId}`,
      headers: { cookie: adminCookie },
      payload: { name: 'Temp Squad Renamed', description: 'Team desc' },
    });
    expect(patchTeam.statusCode).toBe(200);
    expect(patchTeam.json().name).toBe('Temp Squad Renamed');

    const govRes = await app.inject({
      method: 'GET',
      url: '/api/v1/governance/overview',
      headers: { cookie: adminCookie },
    });
    expect(govRes.statusCode).toBe(200);
    expect(Array.isArray(govRes.json().directoryUsers)).toBe(true);
    expect(govRes.json().directoryUsers.length).toBeGreaterThan(0);

    const domainsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/domains',
      headers: { cookie: adminCookie },
    });
    expect(domainsRes.statusCode).toBe(200);
    const found = domainsRes.json().domains.find((d: { id: string }) => d.id === domainId);
    expect(found).toBeDefined();
    expect(found.name).toBe('Temp Domain Renamed');
    expect(found.teams.length).toBe(1);
    expect(found.teams[0].name).toBe('Temp Squad Renamed');

    const delDom = await app.inject({
      method: 'DELETE',
      url: `/api/v1/governance/domains/${domainId}`,
      headers: { cookie: adminCookie },
    });
    expect(delDom.statusCode).toBe(200);
  });

  it('tracks live full manual sync progress in PostgreSQL via ?wait=true and /sync/latest', async () => {
    const trigger = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/sync/catalog?wait=true',
      headers: { cookie: adminCookie },
    });
    expect(trigger.statusCode).toBe(200);
    const { runId, run } = trigger.json();
    expect(runId).toBeTruthy();
    expect(run.status).toBe('succeeded');
    expect(run.detailsJson.phase).toBe('completed');
    expect(run.detailsJson.percent).toBe(100);
    expect(run.detailsJson.snowAppsTotal).toBeGreaterThan(0);
    expect(run.detailsJson.snowAppsDone).toBe(run.detailsJson.snowAppsTotal);
    expect(run.detailsJson.centreonHostsDone).toBeGreaterThan(0);

    const latest = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/sync/latest',
      headers: { cookie: adminCookie },
    });
    expect(latest.statusCode).toBe(200);
    expect(latest.json().run.id).toBe(runId);

    const byId = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/sync/runs/${runId}`,
      headers: { cookie: adminCookie },
    });
    expect(byId.statusCode).toBe(200);
    expect(byId.json().run.id).toBe(runId);
  });

  it('lists upcoming approved CHGs and resolves cmdb_ci to environment, component, or business_app', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/downtimes/changes/upcoming',
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.error).toBeNull();
    const byNum = new Map(
      body.changes.map((c: { number: string }) => [c.number, c]) as Array<
        [
          string,
          {
            number: string;
            resolution: {
              matchType: string;
              defaultEnvironmentId: string | null;
              matchedNodeKey: string | null;
              matchedEnvironmentIds: string[];
            };
          },
        ]
      >,
    );

    expect(byNum.has('CHG0099999')).toBe(false);
    expect(byNum.get('CHG0012345')?.resolution.matchType).toBe('environment');
    expect(byNum.get('CHG0012345')?.resolution.defaultEnvironmentId).toBeTruthy();

    expect(byNum.get('CHG0067890')?.resolution.matchType).toBe('component');
    expect(byNum.get('CHG0067890')?.resolution.matchedNodeKey).toBe('ci-f5-ecom-01');

    expect(byNum.get('CHG0054321')?.resolution.matchType).toBe('business_app');
    expect(byNum.get('CHG0054321')?.resolution.matchedEnvironmentIds.length).toBeGreaterThan(0);
  });

  it('supports independent Business App / Business Service owner fields with email-missing fallback', async () => {
    const saveNotif = await app.inject({
      method: 'PUT',
      url: '/api/v1/admin/settings/notifications',
      headers: { cookie: adminCookie },
      payload: {
        config: {
          enabled: true,
          inAppEnabled: true,
          ownerLookupLevel: 'business_service_then_app',
          ownerSnowField: 'owned_by',
          ownerSnowFieldBusinessApp: 'u_ba_owner',
          ownerSnowFieldBusinessService: 'u_bs_owner',
          notifySnowItOwner: true,
          notifyDomainManagers: false,
          notifyTeamManagers: true,
          notifyTeamEditors: false,
          extraStaticRecipients: [],
          smtp: {
            enabled: false,
            host: '',
            port: 587,
            secure: false,
            username: '',
            fromAddress: 'noreply@snow-bam.local',
          },
          graphApiM365: { enabled: false, tenantId: '', clientId: '', senderUpn: '' },
          webhook: { enabled: false, url: '', format: 'generic' },
        },
        secrets: {},
      },
    });
    expect(saveNotif.statusCode).toBe(200);
    const saved = saveNotif.json().notifications.config;
    expect(saved.ownerSnowFieldBusinessApp).toBe('u_ba_owner');
    expect(saved.ownerSnowFieldBusinessService).toBe('u_bs_owner');

    const envsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/downtimes/environments',
      headers: { cookie: adminCookie },
    });
    const ecomPreprod = envsRes
      .json()
      .find((e: { sysId: string }) => e.sysId === 'bs-ecom-preprod');
    expect(ecomPreprod).toBeDefined();

    const previewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/downtimes/environments/${ecomPreprod.id}/preview`,
      headers: { cookie: adminCookie },
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json().ownerCoordination.resolvedFromLevel).toBe('business_app');
    expect(previewRes.json().ownerCoordination.resolvedFromField).toBe('u_ba_owner');
    expect(previewRes.json().ownerCoordination.resolvedItOwnerEmail).toBe('ba.owner@example.com');
  });

  it('impersonates an INVITED user, enforces target RBAC, audits real admin, and stops cleanly', async () => {
    const candidatesRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/impersonate/candidates',
      headers: { cookie: adminCookie },
    });
    expect(candidatesRes.statusCode).toBe(200);
    const invited = candidatesRes
      .json()
      .users.find((u: { email: string }) => u.email === 'new.colleague@example.com');
    expect(invited).toBeDefined();

    const startRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/impersonate',
      headers: { cookie: adminCookie },
      payload: { userId: invited.id },
    });
    expect(startRes.statusCode).toBe(200);
    expect(startRes.json().user.email).toBe('new.colleague@example.com');
    expect(startRes.json().user.impersonatedBy.email).toBe('admin@example.com');

    // While impersonating a TEAM_VIEWER, admin settings must return 403
    const forbiddenAdmin = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/settings',
      headers: { cookie: adminCookie },
    });
    expect(forbiddenAdmin.statusCode).toBe(403);

    // Stop impersonation restores GLOBAL_ADMIN access
    const stopRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/impersonate/stop',
      headers: { cookie: adminCookie },
    });
    expect(stopRes.statusCode).toBe(200);
    expect(stopRes.json().user.email).toBe('admin@example.com');
    expect(stopRes.json().user.impersonatedBy).toBeUndefined();

    const allowedAdmin = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/settings',
      headers: { cookie: adminCookie },
    });
    expect(allowedAdmin.statusCode).toBe(200);

    const recentAudit = await getDb()
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(10);
    expect(recentAudit.some((l) => l.action === 'auth.impersonation_started')).toBe(true);
    expect(recentAudit.some((l) => l.action === 'auth.impersonation_stopped')).toBe(true);
  });

  it('shows linked domain apps when impersonating an INVITED DOMAIN_VIEWER', async () => {
    const gov = await app.inject({
      method: 'GET',
      url: '/api/v1/governance/overview',
      headers: { cookie: adminCookie },
    });
    expect(gov.statusCode).toBe(200);
    const targetDomain = (
      gov.json().domains as Array<{ id: string; name: string; appIds: string[] }>
    ).find((d) => d.appIds.length > 0);
    expect(targetDomain).toBeDefined();

    const addMember = await app.inject({
      method: 'POST',
      url: `/api/v1/governance/domains/${targetDomain!.id}/members`,
      headers: { cookie: adminCookie },
      payload: { email: 'invited.domain.viewer@example.com', role: 'DOMAIN_VIEWER' },
    });
    expect(addMember.statusCode).toBe(200);
    const invitedId = addMember.json().user.id as string;

    const startRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/impersonate',
      headers: { cookie: adminCookie },
      payload: { userId: invitedId },
    });
    expect(startRes.statusCode).toBe(200);

    try {
      const forbiddenAdmin = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/settings',
        headers: { cookie: adminCookie },
      });
      expect(forbiddenAdmin.statusCode).toBe(403);

      const catalogRes = await app.inject({
        method: 'GET',
        url: '/api/v1/applications',
        headers: { cookie: adminCookie },
      });
      expect(catalogRes.statusCode).toBe(200);
      const catalogApps = catalogRes.json().applications as Array<{
        id: string;
        canEdit: boolean;
      }>;
      expect(catalogApps.length).toBeGreaterThanOrEqual(targetDomain!.appIds.length);
      for (const expectedAppId of targetDomain!.appIds) {
        expect(catalogApps.some((a) => a.id === expectedAppId)).toBe(true);
      }
      expect(catalogApps.every((a) => a.canEdit === false)).toBe(true);

      const domainsRes = await app.inject({
        method: 'GET',
        url: '/api/v1/domains',
        headers: { cookie: adminCookie },
      });
      expect(domainsRes.statusCode).toBe(200);
      const domPayload = (
        domainsRes.json().domains as Array<{ id: string; applications: Array<{ id: string }> }>
      ).find((d) => d.id === targetDomain!.id);
      expect(domPayload).toBeDefined();
      for (const expectedAppId of targetDomain!.appIds) {
        expect(domPayload!.applications.some((a) => a.id === expectedAppId)).toBe(true);
      }
    } finally {
      const stopRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/impersonate/stop',
        headers: { cookie: adminCookie },
      });
      expect(stopRes.statusCode).toBe(200);
    }
  });

  it('exposes availableSnowItDomains and auto-assigns matching apps on domain PATCH', async () => {
    const govRes = await app.inject({
      method: 'GET',
      url: '/api/v1/governance/overview',
      headers: { cookie: adminCookie },
    });
    expect(govRes.statusCode).toBe(200);
    const available = govRes.json().availableSnowItDomains as Array<{
      value: string;
      appCount: number;
    }>;
    expect(available.some((d) => d.value === 'Digital' && d.appCount >= 1)).toBe(true);

    const createDom = await app.inject({
      method: 'POST',
      url: '/api/v1/governance/domains',
      headers: { cookie: adminCookie },
      payload: { name: 'Auto Assign Test Domain' },
    });
    expect(createDom.statusCode).toBe(201);
    const domainId = createDom.json().id as string;

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/governance/domains/${domainId}`,
      headers: { cookie: adminCookie },
      payload: { snowItDomainFilter: 'Digital', autoAssignMatchingApps: true },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().autoAssignedCount).toBeGreaterThanOrEqual(1);

    await app.inject({
      method: 'DELETE',
      url: `/api/v1/governance/domains/${domainId}`,
      headers: { cookie: adminCookie },
    });
  });

  it('returns version metadata on /healthz and updates background scheduler live', async () => {
    const h = await app.inject({ method: 'GET', url: '/healthz' });
    expect(h.statusCode).toBe(200);
    expect(h.json().version).toBeTruthy();
    expect(h.json().gitSha).toBeTruthy();

    const sys = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/system',
      headers: { cookie: adminCookie },
    });
    expect(sys.statusCode).toBe(200);
    expect(sys.json().buildInfo.version).toBeTruthy();
    expect(sys.json().scheduler.serviceNow.intervalUnit).toBe('minutes');
    expect(sys.json().scheduler.centreon.intervalUnit).toBe('seconds');

    const updateSched = await app.inject({
      method: 'PUT',
      url: '/api/v1/admin/settings/scheduler',
      headers: { cookie: adminCookie },
      payload: {
        serviceNow: { autoSyncEnabled: true, catalogSyncIntervalMinutes: 240 },
        centreon: { autoSyncEnabled: true, pollingIntervalSeconds: 300 },
      },
    });
    expect(updateSched.statusCode).toBe(200);
    expect(updateSched.json().scheduler.serviceNow.intervalValue).toBe(240);
    expect(updateSched.json().scheduler.centreon.intervalValue).toBe(300);
  });

  it('sets Permissions-Policy header and serves backup dry-run preview endpoints', async () => {
    const h = await app.inject({ method: 'GET', url: '/healthz' });
    expect(h.headers['permissions-policy']).toContain('camera=()');
    expect(h.headers['permissions-policy']).toContain('geolocation=()');

    const exported = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/db/export?includeSecrets=false',
      headers: { cookie: adminCookie },
    });
    expect(exported.statusCode).toBe(200);

    const previewImport = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/db/import/preview',
      headers: { cookie: adminCookie, 'content-type': 'application/gzip' },
      payload: exported.rawPayload,
    });
    expect(previewImport.statusCode).toBe(200);
    expect(previewImport.json().checksumVerified).toBe(true);
    expect(Array.isArray(previewImport.json().tables)).toBe(true);

    const snap = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/db/snapshots',
      headers: { cookie: adminCookie },
      payload: { label: 'Preview API Test Snap' },
    });
    expect(snap.statusCode).toBe(201);
    const snapId = snap.json().id as string;

    const previewSnap = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/db/snapshots/${snapId}/preview`,
      headers: { cookie: adminCookie },
    });
    expect(previewSnap.statusCode).toBe(200);
    expect(previewSnap.json().checksumVerified).toBe(true);

    await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/db/snapshots/${snapId}`,
      headers: { cookie: adminCookie },
    });
  });

  it('previews diagram reset without mutating DB and clears Centreon bindings transactionally on Save', async () => {
    const envsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/downtimes/environments',
      headers: { cookie: adminCookie },
    });
    expect(envsRes.statusCode).toBe(200);
    const ecomProd = envsRes.json().find((e: { sysId: string }) => e.sysId === 'bs-ecom-prod');
    expect(ecomProd).toBeDefined();
    const envId = ecomProd.id as string;

    const initialRes = await app.inject({
      method: 'GET',
      url: `/api/v1/environments/${envId}/diagram`,
      headers: { cookie: adminCookie },
    });
    expect(initialRes.statusCode).toBe(200);
    const initial = initialRes.json();
    const firstNode = initial.nodes[0];
    expect(firstNode).toBeDefined();

    // Customize diagram: annotation + manual edge + custom Centreon binding
    const saveCustom = await app.inject({
      method: 'PUT',
      url: `/api/v1/environments/${envId}/diagram`,
      headers: { cookie: adminCookie },
      payload: {
        nodes: initial.nodes.map((n: Record<string, unknown>) => ({
          nodeKey: n.nodeKey,
          label: n.label,
          subtitle: n.subtitle,
          description: n.description,
          source: n.source,
          cmdbItemId: n.cmdbItemId,
          customIconKey: n.customIconKey,
          impact: n.impact,
          redundancyGroupId: n.redundancyGroupId,
          positionX: n.positionX,
          positionY: n.positionY,
          parentNodeKey: n.parentNodeKey,
          isSharedOrNetwork: n.isSharedOrNetwork,
        })),
        edges:
          initial.nodes.length >= 2
            ? [
                {
                  sourceNodeKey: initial.nodes[0].nodeKey,
                  targetNodeKey: initial.nodes[1].nodeKey,
                  label: 'Manual Test Link',
                  source: 'manual',
                  style: 'dashed',
                },
              ]
            : [],
        suppressedEdges: [],
        annotations: [
          {
            kind: 'note',
            title: 'Temp Note',
            content: 'Should disappear on previewReset',
            color: '#fef08a',
            positionX: 10,
            positionY: 20,
            width: 220,
            height: 120,
          },
        ],
        redundancyGroups: initial.redundancyGroups,
      },
    });
    expect(saveCustom.statusCode).toBe(200);

    const bindRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/environments/${envId}/diagram/nodes/${encodeURIComponent(firstNode.nodeKey)}/binding`,
      headers: { cookie: adminCookie },
      payload: {
        nodeKey: firstNode.nodeKey,
        mode: 'none',
        hostId: null,
        hostName: null,
        serviceIds: [],
        serviceNames: [],
      },
    });
    expect(bindRes.statusCode).toBe(200);

    // Preview reset with Centreon bindings reset
    const previewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/environments/${envId}/diagram?previewReset=true&resetCentreonBindings=true`,
      headers: { cookie: adminCookie },
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = previewRes.json();
    expect(preview.hasLayoutSaved).toBe(false);
    expect(preview.annotations).toHaveLength(0);
    expect(preview.edges.filter((e: { source: string }) => e.source === 'manual')).toHaveLength(0);
    expect(
      preview.nodes.find((n: { nodeKey: string }) => n.nodeKey === firstNode.nodeKey)?.binding.mode,
    ).toBe('auto');

    // Normal GET must still return saved customizations untouched
    const stillSavedRes = await app.inject({
      method: 'GET',
      url: `/api/v1/environments/${envId}/diagram`,
      headers: { cookie: adminCookie },
    });
    expect(stillSavedRes.statusCode).toBe(200);
    const stillSaved = stillSavedRes.json();
    expect(stillSaved.annotations).toHaveLength(1);
    expect(
      stillSaved.nodes.find((n: { nodeKey: string }) => n.nodeKey === firstNode.nodeKey)?.binding
        .mode,
    ).toBe('none');

    // Save reset with resetCentreonBindings=true -> clears bindings in DB and logs audit metadata
    const saveReset = await app.inject({
      method: 'PUT',
      url: `/api/v1/environments/${envId}/diagram`,
      headers: { cookie: adminCookie },
      payload: {
        nodes: preview.nodes.map((n: Record<string, unknown>) => ({
          nodeKey: n.nodeKey,
          label: n.label,
          subtitle: n.subtitle,
          description: n.description,
          source: n.source,
          cmdbItemId: n.cmdbItemId,
          customIconKey: n.customIconKey,
          impact: n.impact,
          redundancyGroupId: n.redundancyGroupId,
          positionX: n.positionX,
          positionY: n.positionY,
          parentNodeKey: n.parentNodeKey,
          isSharedOrNetwork: n.isSharedOrNetwork,
        })),
        edges: [],
        suppressedEdges: [],
        annotations: [],
        redundancyGroups: preview.redundancyGroups,
        wasReset: true,
        resetCentreonBindings: true,
      },
    });
    expect(saveReset.statusCode).toBe(200);
    const afterSave = saveReset.json();
    expect(afterSave.annotations).toHaveLength(0);
    expect(
      afterSave.nodes.find((n: { nodeKey: string }) => n.nodeKey === firstNode.nodeKey)?.binding
        .mode,
    ).toBe('auto');

    const [audit] = await getDb()
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'diagram.saved'))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    const meta = audit?.metadata as { wasReset?: boolean; resetCentreonBindings?: boolean } | null;
    expect(meta?.wasReset).toBe(true);
    expect(meta?.resetCentreonBindings).toBe(true);
  });

  it('previews and persists diagram monitoring rules without changing other environments', async () => {
    const db = getDb();
    const [env] = await db
      .insert(cmdbItems)
      .values({
        sysId: 'integration-lb-env',
        sysClassName: 'cmdb_ci_business_app',
        name: 'LB integration',
        kind: 'business_app',
      })
      .returning();
    if (!env) throw new Error('Unable to seed the LB integration environment');
    await db.insert(cmdbItems).values([
      {
        sysId: 'integration-lb-upstream',
        sysClassName: 'cmdb_ci_lb_service',
        name: 'integration-agw/rule',
        kind: 'load_balancer',
        attributes: { 'load_balancer.sys_class_name': 'cmdb_ci_cmp_resource' },
      },
      {
        sysId: 'integration-lb-pool',
        sysClassName: 'cmdb_ci_lb_pool',
        name: 'Integration Pool',
        kind: 'ha_pool',
      },
      {
        sysId: 'integration-lb-member',
        sysClassName: 'cmdb_ci_lb_service',
        name: 'integration-virtual-server',
        kind: 'load_balancer',
        attributes: { 'load_balancer.sys_class_name': 'cmdb_ci_netgear' },
      },
      {
        sysId: 'integration-lb-backend',
        sysClassName: 'cmdb_ci_cmp_resource',
        name: 'integration-backend',
        kind: 'cloud_resource',
      },
    ]);
    await db.insert(cmdbRelations).values(
      [
        [env.sysId, 'integration-lb-upstream'],
        ['integration-lb-upstream', 'integration-lb-pool'],
        ['integration-lb-pool', 'integration-lb-member'],
        ['integration-lb-pool', 'integration-lb-backend'],
      ].map(([parentSysId, childSysId]) => {
        if (!parentSysId || !childSysId) throw new Error('Invalid LB integration relation');
        return { parentSysId, childSysId, relationType: 'Depends on::Used by' };
      }),
    );
    await db.insert(centreonStatusCache).values([
      { hostId: 12000, hostName: 'integration-agw', hostStatus: 'OK' },
      { hostId: 12001, hostName: 'integration-backend', hostStatus: 'OK' },
      {
        hostId: 12002,
        hostName: 'integration-netgear',
        hostStatus: 'OK',
        servicesJson: [
          {
            hostId: 12002,
            hostName: 'integration-netgear',
            serviceId: 1,
            name: 'Vserver-/Common/integration-virtual-server',
            status: 'CRITICAL',
            output: '',
            inDowntime: false,
            acknowledged: false,
            lastCheck: null,
            deepLink: null,
          },
        ],
      },
    ]);
    // Seeded directly in the database: drop the reference indexes as a real sync would.
    invalidateHealthSummaryCache();
    const url = `/api/v1/environments/${env.id}/diagram`;
    const headers = { cookie: adminCookie };
    const read = async () => {
      const response = await app.inject({ method: 'GET', url, headers });
      expect(response.statusCode).toBe(200);
      return EnvironmentDiagramResponseSchema.parse(response.json());
    };
    const initial = await read();
    const pool = initial.redundancyGroups[0];
    expect(initial.nodes.find((node) => node.nodeKey === 'integration-lb-upstream')).toMatchObject({
      redundancyGroupId: null,
      health: { matchedBy: 'auto_shared_host', hostId: 12000 },
    });
    expect(initial.nodes.find((node) => node.nodeKey === 'integration-lb-member')).toMatchObject({
      redundancyGroupId: pool?.id,
      poolMembershipOverride: false,
      health: { matchedBy: 'auto_lb_services', status: 'CRITICAL' },
    });
    expect(initial.nodes.find((node) => node.nodeKey === 'integration-lb-backend')).toMatchObject({
      redundancyGroupId: pool?.id,
      health: { matchedBy: 'auto_match', hostId: 12001 },
    });
    expect(initial.edges).toContainEqual(
      expect.objectContaining({
        sourceNodeKey: `pool-${pool?.id}`,
        targetNodeKey: 'integration-lb-backend',
        source: 'cmdb',
        style: 'dashed',
      }),
    );
    expect(initial.edges).toContainEqual(
      expect.objectContaining({
        sourceNodeKey: `pool-${pool?.id}`,
        targetNodeKey: 'integration-lb-member',
        source: 'cmdb',
        style: 'dashed',
      }),
    );
    expect(initial.health.status).toBe('WARNING');
    expect((await computeEnvironmentsHealthBatch([env])).get(env.id)?.status).toBe(
      initial.health.status,
    );

    const payload = { allowLbPoolMembers: false };
    const preview = await app.inject({
      method: 'POST',
      url: `${url}/monitoring/preview`,
      headers,
      payload,
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toContainEqual(
      expect.objectContaining({ nodeKey: 'integration-lb-member', poolName: null }),
    );
    expect((await read()).monitoring?.overrides).toEqual({});

    const save = await app.inject({
      method: 'PUT',
      url,
      headers,
      payload: {
        nodes: initial.nodes,
        edges: initial.edges,
        annotations: initial.annotations,
        redundancyGroups: initial.redundancyGroups,
        monitoringOverrides: payload,
      },
    });
    expect(save.statusCode).toBe(200);
    const updated = await read();
    expect(updated.monitoring).toMatchObject({
      defaults: { allowLbPoolMembers: true },
      overrides: payload,
    });
    expect(
      updated.nodes.find((node) => node.nodeKey === 'integration-lb-member')?.redundancyGroupId,
    ).toBeNull();
    expect(
      updated.edges.some(
        (e) =>
          e.sourceNodeKey === `pool-${pool?.id}` && e.targetNodeKey === 'integration-lb-member',
      ),
    ).toBe(false);
    expect(
      updated.edges.some(
        (e) =>
          e.sourceNodeKey === `pool-${pool?.id}` && e.targetNodeKey === 'integration-lb-backend',
      ),
    ).toBe(true);
    expect(updated.health.status).toBe('CRITICAL');
    expect((await computeEnvironmentsHealthBatch([env])).get(env.id)?.status).toBe(
      updated.health.status,
    );

    // Suppress the CMDB HA pool until Reset -> disappears from groups & does not appear as a node
    expect(pool?.cmdbPoolSysId).toBeTruthy();
    const suppressSave = await app.inject({
      method: 'PUT',
      url,
      headers,
      payload: {
        nodes: updated.nodes.map((n) => ({ ...n, redundancyGroupId: null })),
        edges: [],
        suppressedEdges: [],
        suppressedCmdbPoolSysIds: [pool!.cmdbPoolSysId!],
        annotations: [],
        redundancyGroups: [],
      },
    });
    expect(suppressSave.statusCode).toBe(200);
    const afterSuppress = await read();
    expect(afterSuppress.redundancyGroups).toEqual([]);
    expect(afterSuppress.suppressedCmdbPoolSysIds).toEqual([pool!.cmdbPoolSysId!]);
    expect(afterSuppress.nodes.some((n) => n.nodeKey === pool!.cmdbPoolSysId)).toBe(false);

    // Preview reset + save with wasReset: true restores the CMDB HA pool
    const resetPreview = await app.inject({
      method: 'GET',
      url: `${url}?previewReset=true`,
      headers,
    });
    expect(resetPreview.statusCode).toBe(200);
    const resetParsed = EnvironmentDiagramResponseSchema.parse(resetPreview.json());
    expect(resetParsed.redundancyGroups.some((g) => g.cmdbPoolSysId === pool!.cmdbPoolSysId)).toBe(
      true,
    );

    const resetSave = await app.inject({
      method: 'PUT',
      url,
      headers,
      payload: {
        nodes: resetParsed.nodes,
        edges: resetParsed.edges,
        suppressedEdges: [],
        suppressedCmdbPoolSysIds: [pool!.cmdbPoolSysId!],
        annotations: [],
        redundancyGroups: resetParsed.redundancyGroups,
        wasReset: true,
      },
    });
    expect(resetSave.statusCode).toBe(200);
    const afterReset = await read();
    expect(afterReset.suppressedCmdbPoolSysIds).toEqual([]);
    expect(afterReset.redundancyGroups.some((g) => g.cmdbPoolSysId === pool!.cmdbPoolSysId)).toBe(
      true,
    );
  });

  it('supports a server belonging to multiple CMDB lb_pools with dashed links and rollup in both pools', async () => {
    const db = getDb();
    const [env] = await db
      .insert(cmdbItems)
      .values({
        sysId: 'integration-multipool-env',
        sysClassName: 'cmdb_ci_service',
        name: 'Multi-Pool Env',
        kind: 'business_service',
      })
      .returning();
    if (!env) throw new Error('Unable to seed multi-pool env');

    await db.insert(cmdbItems).values([
      {
        sysId: 'mp-lb-svc',
        sysClassName: 'cmdb_ci_lb_service',
        name: 'mp-lb-svc',
        kind: 'load_balancer',
      },
      {
        sysId: 'mp-pool-1',
        sysClassName: 'cmdb_ci_lb_pool',
        name: 'Pool One',
        kind: 'ha_pool',
      },
      {
        sysId: 'mp-pool-2',
        sysClassName: 'cmdb_ci_lb_pool',
        name: 'Pool Two',
        kind: 'ha_pool',
      },
      {
        sysId: 'mp-srv-shared',
        sysClassName: 'cmdb_ci_server',
        name: 'mp-srv-shared',
        kind: 'server',
      },
      {
        sysId: 'mp-srv-ok-1',
        sysClassName: 'cmdb_ci_server',
        name: 'mp-srv-ok-1',
        kind: 'server',
      },
      {
        sysId: 'mp-srv-ok-2',
        sysClassName: 'cmdb_ci_server',
        name: 'mp-srv-ok-2',
        kind: 'server',
      },
    ]);
    await db.insert(cmdbRelations).values([
      { parentSysId: env.sysId, childSysId: 'mp-lb-svc', relationType: 'Depends on::Used by' },
      { parentSysId: 'mp-lb-svc', childSysId: 'mp-pool-1', relationType: 'Depends on::Used by' },
      { parentSysId: 'mp-lb-svc', childSysId: 'mp-pool-2', relationType: 'Depends on::Used by' },
      {
        parentSysId: 'mp-pool-1',
        childSysId: 'mp-srv-shared',
        relationType: 'Depends on::Used by',
      },
      {
        parentSysId: 'mp-pool-2',
        childSysId: 'mp-srv-shared',
        relationType: 'Depends on::Used by',
      },
      { parentSysId: 'mp-pool-1', childSysId: 'mp-srv-ok-1', relationType: 'Depends on::Used by' },
      { parentSysId: 'mp-pool-2', childSysId: 'mp-srv-ok-2', relationType: 'Depends on::Used by' },
    ]);
    await db.insert(centreonStatusCache).values([
      { hostId: 13001, hostName: 'mp-srv-shared', hostStatus: 'CRITICAL', servicesJson: [] },
      { hostId: 13002, hostName: 'mp-srv-ok-1', hostStatus: 'OK', servicesJson: [] },
      { hostId: 13003, hostName: 'mp-srv-ok-2', hostStatus: 'OK', servicesJson: [] },
    ]);
    invalidateHealthSummaryCache();

    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/environments/${env.id}/diagram`,
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
    const parsed = EnvironmentDiagramResponseSchema.parse(res.json());
    const p1 = parsed.redundancyGroups.find((g) => g.cmdbPoolSysId === 'mp-pool-1')!;
    const p2 = parsed.redundancyGroups.find((g) => g.cmdbPoolSysId === 'mp-pool-2')!;
    expect(p1).toBeDefined();
    expect(p2).toBeDefined();

    const sharedNode = parsed.nodes.find((n) => n.nodeKey === 'mp-srv-shared')!;
    expect(sharedNode.redundancyGroupIds.sort()).toEqual([p1.id, p2.id].sort());
    expect(parsed.edges).toContainEqual(
      expect.objectContaining({
        sourceNodeKey: `pool-${p1.id}`,
        targetNodeKey: 'mp-srv-shared',
        style: 'dashed',
      }),
    );
    expect(parsed.edges).toContainEqual(
      expect.objectContaining({
        sourceNodeKey: `pool-${p2.id}`,
        targetNodeKey: 'mp-srv-shared',
        style: 'dashed',
      }),
    );
    // Shared server is CRITICAL while each pool has 1 OK server (minHealthy=1) -> both WARNING degraded
    expect(parsed.health.status).toBe('WARNING');
    expect(parsed.health.degraded).toBe(true);
    expect(parsed.health.groups).toHaveLength(2);
    for (const gr of parsed.health.groups) {
      expect(gr).toMatchObject({
        status: 'WARNING',
        degraded: true,
        totalCriticalMembers: 2,
        healthyCount: 1,
        downCount: 1,
      });
    }
  });

  it('completes a full DR backup export, wipe, restore drill with row-count parity', async () => {
    const exported = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/db/export?includeSecrets=true',
      headers: { cookie: adminCookie },
    });
    expect(exported.statusCode).toBe(200);

    const beforeApps = await getDb()
      .select({ id: cmdbItems.id })
      .from(cmdbItems)
      .where(eq(cmdbItems.kind, 'business_app'));
    expect(beforeApps.length).toBeGreaterThan(0);

    // Simulate data loss across business tables while keeping the active admin session alive
    await getDb().execute(
      sql`TRUNCATE TABLE downtime_executions, diagram_annotations, diagram_edges, component_centreon_bindings, diagram_nodes, diagram_redundancy_groups, environment_diagrams, team_applications, domain_applications, cmdb_relations, cmdb_items RESTART IDENTITY CASCADE`,
    );
    const wipedApps = await getDb()
      .select({ id: cmdbItems.id })
      .from(cmdbItems)
      .where(eq(cmdbItems.kind, 'business_app'));
    expect(wipedApps).toHaveLength(0);

    const imported = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/db/import',
      headers: { cookie: adminCookie, 'content-type': 'application/gzip' },
      payload: exported.rawPayload,
    });
    expect(imported.statusCode).toBe(200);
    const body = imported.json<{ ok: boolean; safetySnapshotId: string }>();
    expect(body.ok).toBe(true);
    expect(body.safetySnapshotId).toBeTruthy();

    const afterApps = await getDb()
      .select({ id: cmdbItems.id })
      .from(cmdbItems)
      .where(eq(cmdbItems.kind, 'business_app'));
    expect(afterApps.length).toBe(beforeApps.length);

    // Confirm encrypted secrets remain readable after DR restore
    const settingsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/settings',
      headers: { cookie: adminCookie },
    });
    expect(settingsRes.statusCode).toBe(200);
    expect(settingsRes.json().centreon.secrets.apiToken.hasValue).toBe(true);
  });
});
