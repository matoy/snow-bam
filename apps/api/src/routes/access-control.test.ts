import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '../db/client.js';
import {
  cmdbItems,
  domainApplications,
  domainMemberships,
  domains,
  teamApplications,
  teamMemberships,
  teams,
  users,
} from '../db/schema.js';
import { createLocalUser, signIn, startTestApp, stopTestApp, type ApiCall } from '../test/app.js';

const ROUTES_DIR = import.meta.dirname;
const NO_SESSION_REQUIRED = [
  'GET /api/v1/auth/providers',
  'GET /api/v1/auth/me',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/logout',
  'GET /api/v1/auth/oidc/login',
  'GET /api/v1/auth/oidc/callback',
  'GET /api/v1/branding',
];
/** Writes any signed-in user may do: they only affect that user or need an approved change. */
const ANY_USER_WRITES = [
  'PATCH /api/v1/auth/preferences',
  'POST /api/v1/auth/impersonate/stop',
  'POST /api/v1/auth/logout',
  'POST /api/v1/auth/login',
  'POST /api/v1/downtimes/execute',
  'POST /api/v1/notifications/:id/read',
  'POST /api/v1/notifications/read-all',
];
/** Reads live data without changing the saved diagram or the application. */
const READER_ALLOWED_WRITES = [
  'POST /api/v1/environments/:envId/diagram/refresh-centreon',
  'POST /api/v1/applications/:id/sync',
];

/** A valid member payload, so that validation does not hide a missing permission check. */
function payloadFor(url: string): object {
  if (!url.endsWith('/members')) return {};
  return {
    email: 'nobody@example.com',
    role: url.includes('/teams/') ? 'TEAM_VIEWER' : 'DOMAIN_VIEWER',
  };
}

/** Reads the route files, so that a new route is covered without editing this test. */
function declaredRoutes(): string[] {
  return fs
    .readdirSync(ROUTES_DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.routes.ts'))
    .flatMap((file) =>
      [
        ...fs
          .readFileSync(path.join(ROUTES_DIR, file), 'utf8')
          .matchAll(/app\.(get|post|put|patch|delete)\(\s*'(\/api\/[^']+)'/g),
      ].map(([, method, url]) => `${method!.toUpperCase()} ${url}`),
    );
}

describe.skipIf(!process.env.DATABASE_URL)('access control of every API route', () => {
  let app: FastifyInstance;
  let reader: ApiCall;
  let outsider: ApiCall;
  let teamEditor: ApiCall;
  let domainViewer: ApiCall;
  const params: Record<string, string> = {};
  const userIds: string[] = [];
  let domainId = '';
  let directDomainAppId = '';
  let otherAppId = '';

  const fill = (url: string) =>
    url.replace(/:(\w+)/g, (_, name: string) => params[name] ?? crypto.randomUUID());

  beforeAll(async () => {
    app = await startTestApp();
    const db = getDb();
    const [domain] = await db.insert(domains).values({ name: 'Access control' }).returning();
    domainId = domain!.id;
    const [team] = await db.insert(teams).values({ domainId, name: 'Access team' }).returning();
    const items = await db
      .select()
      .from(cmdbItems)
      .where(
        inArray(cmdbItems.sysId, [
          'ba-ecommerce-001',
          'ba-payments-004',
          'ba-erp-002',
          'bs-ecom-prod',
        ]),
      );
    params.domainId = domainId;
    params.teamId = team!.id;
    params.envId = items.find(({ sysId }) => sysId === 'bs-ecom-prod')!.id;
    params.id = items.find(({ sysId }) => sysId === 'ba-ecommerce-001')!.id;
    directDomainAppId = items.find(({ sysId }) => sysId === 'ba-payments-004')!.id;
    otherAppId = items.find(({ sysId }) => sysId === 'ba-erp-002')!.id;
    params.nodeKey = 'any';

    userIds.push(await createLocalUser('access-reader@example.com', 'GLOBAL_READER'));
    userIds.push(await createLocalUser('access-outsider@example.com'));
    userIds.push(await createLocalUser('access-editor@example.com'));
    userIds.push(await createLocalUser('access-domain-viewer@example.com'));
    params.userId = userIds[1]!;
    await db.insert(teamMemberships).values({
      teamId: params.teamId,
      userId: userIds[2]!,
      role: 'TEAM_EDITOR',
    });
    await db.insert(domainMemberships).values({
      domainId,
      userId: userIds[3]!,
      role: 'DOMAIN_VIEWER',
    });
    await db.insert(domainApplications).values({ domainId, appItemId: directDomainAppId });
    await db.insert(teamApplications).values({ teamId: params.teamId, appItemId: params.id });
    reader = await signIn(app, 'access-reader@example.com');
    outsider = await signIn(app, 'access-outsider@example.com');
    teamEditor = await signIn(app, 'access-editor@example.com');
    domainViewer = await signIn(app, 'access-domain-viewer@example.com');
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(domains).where(inArray(domains.id, [domainId]));
    await db.delete(users).where(inArray(users.id, userIds));
    await stopTestApp(app);
  });

  it('requires a session everywhere except on the documented public routes', async () => {
    const routes = declaredRoutes().filter((route) => !NO_SESSION_REQUIRED.includes(route));
    expect(routes.length).toBeGreaterThan(60);
    const statuses: Record<string, number> = {};
    for (const route of routes) {
      const [method, url] = route.split(' ') as ['GET', string];
      statuses[route] = (
        await app.inject({
          method,
          url: fill(url),
          ...(method === 'GET' ? {} : { payload: {} }),
        })
      ).statusCode;
    }
    expect(Object.entries(statuses).filter(([, status]) => status !== 401)).toEqual([]);
  });

  it('refuses every administrative and editing action to a read-only user', async () => {
    const allowed = [...ANY_USER_WRITES, ...READER_ALLOWED_WRITES];
    const routes = declaredRoutes().filter(
      (route) =>
        (!route.startsWith('GET ') || route.includes('/admin/')) && !allowed.includes(route),
    );
    const accepted: Array<[string, number]> = [];
    for (const route of routes) {
      const [method, url] = route.split(' ') as [string, string];
      const { statusCode } = await reader(
        method,
        fill(url),
        method === 'GET' ? undefined : payloadFor(url),
      );
      if (statusCode !== 403) accepted.push([route, statusCode]);
    }
    expect(accepted).toEqual([]);
  });

  it('hides applications and diagrams from users outside their domains and teams', async () => {
    expect((await outsider('GET', fill('/api/v1/applications/:id'))).statusCode).toBe(403);
    expect((await outsider('POST', fill('/api/v1/applications/:id/sync'))).statusCode).toBe(403);
    expect((await outsider('GET', fill('/api/v1/environments/:envId/diagram'))).statusCode).toBe(
      403,
    );
    const catalog = (await outsider('GET', '/api/v1/applications')).json();
    expect(catalog.applications).toEqual([]);
  });

  it('gives team editors their own applications only', async () => {
    const own = await teamEditor('GET', fill('/api/v1/environments/:envId/diagram'));
    expect(own.statusCode).toBe(200);
    expect(own.json().canEdit).toBe(true);
    const catalog = (await teamEditor('GET', '/api/v1/applications')).json();
    expect(catalog.applications.map(({ sysId }: { sysId: string }) => sysId)).toEqual([
      'ba-ecommerce-001',
    ]);
    const addMember = await teamEditor('POST', fill('/api/v1/governance/teams/:teamId/members'), {
      email: 'nobody@example.com',
      role: 'TEAM_VIEWER',
    });
    expect(addMember.statusCode).toBe(403);
  });

  it('gives domain viewers read-only access to apps linked directly or via domain teams', async () => {
    const catalogRes = await domainViewer('GET', '/api/v1/applications');
    expect(catalogRes.statusCode).toBe(200);
    const catalogApps = catalogRes.json().applications as Array<{
      sysId: string;
      canEdit: boolean;
    }>;
    expect(catalogApps.map((a) => a.sysId).sort()).toEqual(['ba-ecommerce-001', 'ba-payments-004']);
    expect(catalogApps.every((a) => a.canEdit === false)).toBe(true);

    const domainsRes = await domainViewer('GET', '/api/v1/domains');
    expect(domainsRes.statusCode).toBe(200);
    const visibleDomains = domainsRes.json().domains as Array<{
      id: string;
      applications: Array<{ sysId: string }>;
    }>;
    expect(visibleDomains.map((d) => d.id)).toEqual([domainId]);
    expect(visibleDomains[0]!.applications.map((a) => a.sysId).sort()).toEqual([
      'ba-ecommerce-001',
      'ba-payments-004',
    ]);

    const detail = await domainViewer('GET', fill('/api/v1/applications/:id'));
    expect(detail.statusCode).toBe(200);
    expect(detail.json().canEdit).toBe(false);

    const diagram = await domainViewer('GET', fill('/api/v1/environments/:envId/diagram'));
    expect(diagram.statusCode).toBe(200);
    expect(diagram.json().canEdit).toBe(false);

    expect(
      (await reader('GET', fill('/api/v1/environments/:envId/diagram/history'))).statusCode,
    ).toBe(403);
    expect(
      (await outsider('GET', fill('/api/v1/environments/:envId/diagram/history'))).statusCode,
    ).toBe(403);
    expect(
      (await domainViewer('GET', fill('/api/v1/environments/:envId/diagram/history'))).statusCode,
    ).toBe(403);
    expect(
      (await teamEditor('GET', fill('/api/v1/environments/:envId/diagram/history'))).statusCode,
    ).toBe(200);

    expect((await domainViewer('GET', `/api/v1/applications/${otherAppId}`)).statusCode).toBe(403);
  });
});
