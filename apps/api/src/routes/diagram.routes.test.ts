import type { FastifyInstance } from 'fastify';
import { eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EnvironmentDiagramResponse } from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import { cmdbItems, notifications, users } from '../db/schema.js';
import {
  ADMIN,
  createLocalUser,
  signIn,
  startTestApp,
  stopTestApp,
  type ApiCall,
} from '../test/app.js';

describe.skipIf(!process.env.DATABASE_URL)('diagram, application and personal routes', () => {
  let app: FastifyInstance;
  let admin: ApiCall;
  let envUrl = '';
  let original: EnvironmentDiagramResponse;
  const ids: Record<string, string> = {};

  function savePayload(diagram: EnvironmentDiagramResponse) {
    return {
      nodes: diagram.nodes,
      edges: diagram.edges,
      suppressedEdges: diagram.suppressedEdges,
      annotations: diagram.annotations,
      redundancyGroups: diagram.redundancyGroups,
    };
  }

  beforeAll(async () => {
    app = await startTestApp();
    admin = await signIn(app, ADMIN.email, ADMIN.password);
    const rows = await getDb()
      .select({ id: cmdbItems.id, sysId: cmdbItems.sysId })
      .from(cmdbItems)
      .where(inArray(cmdbItems.sysId, ['ba-ecommerce-001', 'bs-ecom-preprod']));
    for (const { id, sysId } of rows) ids[sysId] = id;
    envUrl = `/api/v1/environments/${ids['bs-ecom-preprod']}/diagram`;
    original = (await admin('GET', envUrl)).json();
  });

  afterAll(async () => {
    await admin('PUT', envUrl, { ...savePayload(original), resetCentreonBindings: true });
    await getDb().delete(users).where(like(users.email, 'personal-%@example.com'));
    await stopTestApp(app);
  });

  it('adds, binds and removes components', async () => {
    const added = await admin('POST', `${envUrl}/external`, { label: '  Fraud API  ' });
    const node = added
      .json<EnvironmentDiagramResponse>()
      .nodes.find(({ label }) => label === 'Fraud API')!;
    expect(node).toMatchObject({ source: 'external', customIconKey: 'external-system' });
    expect((await admin('POST', `${envUrl}/external`, { label: '' })).statusCode).toBe(400);

    const [host] = (await admin('GET', '/api/v1/centreon/search?q=')).json();
    const bindingUrl = `${envUrl}/nodes/${node.nodeKey}/binding`;
    const bound = await admin('PUT', bindingUrl, {
      mode: 'host',
      hostId: host.hostId,
      hostName: host.hostName,
    });
    const boundNode = bound
      .json<EnvironmentDiagramResponse>()
      .nodes.find(({ nodeKey }) => nodeKey === node.nodeKey)!;
    expect(boundNode.binding).toMatchObject({ mode: 'host', hostId: host.hostId });
    expect(boundNode.health.hostName).toBe(host.hostName);
    const reread = (await admin('GET', envUrl)).json<EnvironmentDiagramResponse>();
    expect(reread).toEqual(bound.json());

    const check = { hostId: 1, hostName: 'lb', serviceId: 2, serviceName: 'vs' };
    const duplicated = await admin('PUT', bindingUrl, {
      mode: 'services',
      checkTargets: [check, check],
    });
    expect(duplicated.statusCode).toBe(400);

    const removed = await admin('DELETE', `${envUrl}/nodes/${node.nodeKey}`);
    expect(
      removed
        .json<EnvironmentDiagramResponse>()
        .nodes.some(({ nodeKey }) => nodeKey === node.nodeKey),
    ).toBe(false);
    const afterRemoval = (await admin('GET', envUrl)).json<EnvironmentDiagramResponse>();
    expect(afterRemoval.nodes.some(({ nodeKey }) => nodeKey === node.nodeKey)).toBe(false);
  });

  it('adds a CMDB item found by search and refuses unknown ones', async () => {
    const results = (await admin('GET', '/api/v1/cmdb/search?q=')).json();
    const known = new Set(original.nodes.map(({ nodeKey }) => nodeKey));
    const candidate = results.find(({ sysId }: { sysId: string }) => !known.has(sysId));
    expect(candidate.inferredIcon).toBeTruthy();
    const added = await admin('POST', `${envUrl}/third-party-ci`, { sysId: candidate.sysId });
    expect(
      added
        .json<EnvironmentDiagramResponse>()
        .nodes.find(({ nodeKey }) => nodeKey === candidate.sysId),
    ).toMatchObject({ source: 'cmdb_third_party' });
    expect(
      (await admin('POST', `${envUrl}/third-party-ci`, { sysId: 'does-not-exist' })).statusCode,
    ).toBe(404);
  });

  it('saves diagrams larger than one insert batch and ignores unknown pools', async () => {
    const current: EnvironmentDiagramResponse = (await admin('GET', envUrl)).json();
    const extra = Array.from({ length: 1100 }, (_, index) => ({
      nodeKey: `bulk-${index}`,
      label: `Bulk ${index}`,
      source: 'external',
      redundancyGroupId: index === 0 ? crypto.randomUUID() : null,
      positionX: index,
      positionY: 0,
    }));
    const saved = await admin('PUT', envUrl, {
      ...savePayload(current),
      nodes: [...current.nodes, ...extra],
    });
    expect(saved.statusCode).toBe(200);
    const bulk = saved
      .json<EnvironmentDiagramResponse>()
      .nodes.filter(({ nodeKey }) => nodeKey.startsWith('bulk-'));
    expect(bulk).toHaveLength(1100);
    expect(bulk.find(({ nodeKey }) => nodeKey === 'bulk-0')?.redundancyGroupId).toBeNull();
  });

  it('rejects duplicated keys and dangling references before touching the saved diagram', async () => {
    const before: EnvironmentDiagramResponse = (await admin('GET', envUrl)).json();
    const duplicated = { ...before.nodes[0]!, label: 'Duplicate' };
    const failed = await admin('PUT', envUrl, {
      ...savePayload(before),
      nodes: [duplicated, duplicated],
    });
    expect(failed.statusCode).toBe(400);
    expect(JSON.stringify(failed.json().issues)).toContain('Duplicate nodeKey');

    const dangling = await admin('PUT', envUrl, {
      ...savePayload(before),
      nodes: [
        ...before.nodes,
        {
          nodeKey: 'dangling',
          label: 'Dangling',
          source: 'cmdb',
          cmdbItemId: crypto.randomUUID(),
          positionX: 0,
          positionY: 0,
        },
      ],
    });
    expect(dangling.statusCode).toBe(400);
    expect((await admin('GET', '/api/v1/environments/not-a-uuid/diagram')).statusCode).toBe(400);

    const after: EnvironmentDiagramResponse = (await admin('GET', envUrl)).json();
    expect(after.nodes.map(({ nodeKey }) => nodeKey).sort()).toEqual(
      before.nodes.map(({ nodeKey }) => nodeKey).sort(),
    );
  });

  it('refreshes Centreon statuses and reports the time', async () => {
    const start = Date.now();
    const refreshed = (await admin('POST', `${envUrl}/refresh-centreon`)).json();
    expect(Date.parse(refreshed.environment.lastCentreonSyncAt)).toBeGreaterThanOrEqual(
      start - 1000,
    );
  });

  it('describes an application with its environments and data interfaces', async () => {
    const url = `/api/v1/applications/${ids['ba-ecommerce-001']}`;
    const detail = (await admin('GET', url)).json();
    expect(detail.environments.map(({ sysId }: { sysId: string }) => sysId)).toContain(
      'bs-ecom-preprod',
    );
    expect(detail.dataInterfaces).toContainEqual(
      expect.objectContaining({ name: 'IF-ECOM-PAY-AUTH', counterpartAppSysId: 'ba-payments-004' }),
    );
    expect((await admin('POST', `${url}/sync`)).json().itemCount).toBeGreaterThan(0);
    expect((await admin('GET', `/api/v1/applications/${ids['bs-ecom-preprod']}`)).statusCode).toBe(
      404,
    );
  });

  it('keeps notifications and preferences private to each user', async () => {
    const ownerId = await createLocalUser('personal-owner@example.com');
    await createLocalUser('personal-other@example.com');
    const [row] = await getDb()
      .insert(notifications)
      .values({ recipientUserId: ownerId, title: 'T', body: 'B' })
      .returning({ id: notifications.id });
    const owner = await signIn(app, 'personal-owner@example.com');
    const other = await signIn(app, 'personal-other@example.com');

    expect((await other('GET', '/api/v1/notifications')).json().items).toEqual([]);
    await other('POST', `/api/v1/notifications/${row!.id}/read`);
    expect((await owner('GET', '/api/v1/notifications')).json().unreadCount).toBe(1);
    await owner('POST', `/api/v1/notifications/${row!.id}/read`);
    expect((await owner('GET', '/api/v1/notifications')).json().unreadCount).toBe(0);

    expect(
      (await owner('PATCH', '/api/v1/auth/preferences', { locale: 'fr', theme: 'dark' })).json()
        .user,
    ).toMatchObject({ locale: 'fr', theme: 'dark' });
    expect((await owner('PATCH', '/api/v1/auth/preferences', { locale: 'xx' })).statusCode).toBe(
      400,
    );
    const [otherRow] = await getDb()
      .select({ locale: users.locale })
      .from(users)
      .where(eq(users.email, 'personal-other@example.com'));
    expect(otherRow?.locale).toBe('en');
  });

  it('rejects invalid settings and tests the connectors', async () => {
    for (const name of ['connector-mode', 'servicenow', 'centreon', 'oidc', 'notifications']) {
      expect((await admin('PUT', `/api/v1/admin/settings/${name}`, {})).statusCode, name).toBe(400);
    }
    expect((await admin('POST', '/api/v1/admin/test/servicenow')).json().ok).toBe(true);
    expect((await admin('POST', '/api/v1/admin/test/centreon')).json().ok).toBe(true);
    expect((await app.inject('/api/v1/auth/oidc/login')).statusCode).toBe(400);
    expect((await app.inject('/api/v1/auth/oidc/callback')).headers.location).toBe(
      '/login?error=oidc_disabled',
    );
  });
});
