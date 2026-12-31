import type { FastifyInstance } from 'fastify';
import { eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DiagramHistoryResponse, EnvironmentDiagramResponse } from '@snow-bam/shared';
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
    const candidate = results.find(
      ({ sysId, kind }: { sysId: string; kind: string }) => !known.has(sysId) && kind !== 'ha_pool',
    );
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

  it('materializes a third-party lb_pool as an HA pool, imports its direct children, and is idempotent', async () => {
    const first = (
      await admin('POST', `${envUrl}/third-party-ci`, { sysId: 'ci-lb-pool-shared-01' })
    ).json<EnvironmentDiagramResponse>();
    const pool = first.redundancyGroups.find((g) => g.cmdbPoolSysId === 'ci-lb-pool-shared-01');
    expect(pool).toBeDefined();
    expect(pool?.minHealthy).toBe(1);
    expect(first.nodes.some((n) => n.nodeKey === 'ci-lb-pool-shared-01')).toBe(false);

    const api1 = first.nodes.find((n) => n.nodeKey === 'ci-shared-api-01');
    const api2 = first.nodes.find((n) => n.nodeKey === 'ci-shared-api-02');
    expect(api1).toMatchObject({ source: 'cmdb_third_party', redundancyGroupId: pool!.id });
    expect(api2).toMatchObject({ source: 'cmdb_third_party', redundancyGroupId: pool!.id });
    expect(first.edges).toContainEqual(
      expect.objectContaining({
        sourceNodeKey: `pool-${pool!.id}`,
        targetNodeKey: 'ci-shared-api-01',
        style: 'dashed',
      }),
    );
    expect(first.edges).toContainEqual(
      expect.objectContaining({
        sourceNodeKey: `pool-${pool!.id}`,
        targetNodeKey: 'ci-shared-api-02',
        style: 'dashed',
      }),
    );

    // Re-adding the same pool must not duplicate the pool or its child nodes or links
    const second = (
      await admin('POST', `${envUrl}/third-party-ci`, { sysId: 'ci-lb-pool-shared-01' })
    ).json<EnvironmentDiagramResponse>();
    expect(
      second.redundancyGroups.filter((g) => g.cmdbPoolSysId === 'ci-lb-pool-shared-01'),
    ).toHaveLength(1);
    expect(second.nodes.filter((n) => n.nodeKey === 'ci-shared-api-01')).toHaveLength(1);
    expect(second.nodes.filter((n) => n.nodeKey === 'ci-shared-api-02')).toHaveLength(1);
    expect(
      second.edges.filter(
        (e) => e.sourceNodeKey === `pool-${pool!.id}` && e.targetNodeKey === 'ci-shared-api-01',
      ),
    ).toHaveLength(1);

    // Suppressing the pool keeps its members detached on the diagram; re-adding restores the pool
    await admin('PUT', envUrl, {
      ...savePayload(second),
      nodes: second.nodes.map((n) =>
        n.redundancyGroupId === pool!.id
          ? { ...n, redundancyGroupId: null, poolMembershipOverride: true }
          : n,
      ),
      redundancyGroups: second.redundancyGroups.filter((g) => g.id !== pool!.id),
      suppressedCmdbPoolSysIds: ['ci-lb-pool-shared-01'],
    });
    const afterDelete = (await admin('GET', envUrl)).json<EnvironmentDiagramResponse>();
    expect(
      afterDelete.redundancyGroups.some((g) => g.cmdbPoolSysId === 'ci-lb-pool-shared-01'),
    ).toBe(false);
    expect(
      afterDelete.nodes.find((n) => n.nodeKey === 'ci-shared-api-01')?.redundancyGroupId,
    ).toBeNull();

    const restored = (
      await admin('POST', `${envUrl}/third-party-ci`, { sysId: 'ci-lb-pool-shared-01' })
    ).json<EnvironmentDiagramResponse>();
    const restoredPool = restored.redundancyGroups.find(
      (g) => g.cmdbPoolSysId === 'ci-lb-pool-shared-01',
    );
    expect(restoredPool).toBeDefined();
    expect(restored.suppressedCmdbPoolSysIds).not.toContain('ci-lb-pool-shared-01');
    expect(restored.nodes.find((n) => n.nodeKey === 'ci-shared-api-01')?.redundancyGroupId).toBe(
      restoredPool!.id,
    );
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

  it('records diagram mutations newest-first with pagination and validates query params', async () => {
    expect((await admin('GET', `${envUrl}/history?limit=0`)).statusCode).toBe(400);
    expect((await admin('GET', `${envUrl}/history?offset=-1`)).statusCode).toBe(400);

    const added = (
      await admin('POST', `${envUrl}/external`, { label: 'History Audit Target' })
    ).json<EnvironmentDiagramResponse>();
    const extNode = added.nodes.find((n) => n.label === 'History Audit Target')!;
    expect(extNode).toBeDefined();

    const [host] = (await admin('GET', '/api/v1/centreon/search?q=')).json();
    await admin('PUT', `${envUrl}/nodes/${extNode.nodeKey}/binding`, {
      mode: 'host',
      hostId: host.hostId,
      hostName: host.hostName,
    });
    await admin('DELETE', `${envUrl}/nodes/${extNode.nodeKey}`);

    const afterDelete = (await admin('GET', envUrl)).json<EnvironmentDiagramResponse>();
    await admin('PUT', envUrl, {
      ...savePayload(afterDelete),
      wasReset: true,
      resetCentreonBindings: false,
    });

    const page1Res = await admin('GET', `${envUrl}/history?limit=2&offset=0`);
    expect(page1Res.statusCode).toBe(200);
    const page1 = page1Res.json<DiagramHistoryResponse>();
    expect(page1.total).toBeGreaterThanOrEqual(4);
    expect(page1.hasMore).toBe(true);
    expect(page1.entries.map((e) => e.action)).toEqual(['diagram.saved', 'diagram.node_removed']);
    expect(page1.entries[0]!.metadata).toMatchObject({
      wasReset: true,
      resetCentreonBindings: false,
    });
    expect(page1.entries[1]!.metadata).toMatchObject({
      nodeKey: extNode.nodeKey,
      label: 'History Audit Target',
      source: 'external',
    });

    const page2 = (
      await admin('GET', `${envUrl}/history?limit=2&offset=2`)
    ).json<DiagramHistoryResponse>();
    expect(page2.entries.map((e) => e.action)).toEqual([
      'diagram.binding_updated',
      'diagram.external_added',
    ]);
    expect(page2.entries[0]!.metadata).toMatchObject({
      nodeKey: extNode.nodeKey,
      label: 'History Audit Target',
      mode: 'host',
      hostName: host.hostName,
    });
    expect(page2.entries[1]!.metadata).toMatchObject({
      nodeKey: extNode.nodeKey,
      label: 'History Audit Target',
    });
  });

  it('persists pool serviceChecks, sanitizes non-members, scopes pool health, and clears on reset', async () => {
    const current = (await admin('GET', envUrl)).json<EnvironmentDiagramResponse>();
    const [host] = (await admin('GET', '/api/v1/centreon/search?q=')).json();
    const okService =
      host.services.find((s: { status: string }) => s.status === 'OK') ?? host.services[0];
    expect(okService).toBeDefined();

    const poolId = '70000000-0000-4000-8000-000000000001';
    const targetNode = current.nodes[0]!;
    const bound = (
      await admin('PUT', `${envUrl}/nodes/${targetNode.nodeKey}/binding`, {
        mode: 'host',
        hostId: host.hostId,
        hostName: host.hostName,
      })
    ).json<EnvironmentDiagramResponse>();

    const saved = await admin('PUT', envUrl, {
      ...savePayload(bound),
      nodes: bound.nodes.map((n) =>
        n.nodeKey === targetNode.nodeKey
          ? {
              ...n,
              redundancyGroupId: poolId,
              redundancyGroupIds: [poolId],
              poolMembershipOverride: true,
            }
          : n,
      ),
      redundancyGroups: [
        ...bound.redundancyGroups,
        {
          id: poolId,
          name: 'Scoped Service Pool',
          minHealthy: 1,
          color: '#0ea5e9',
          serviceChecks: [
            {
              nodeKey: targetNode.nodeKey,
              hostId: host.hostId,
              serviceId: okService.serviceId,
              serviceName: okService.name,
            },
            // Duplicate should be deduplicated
            {
              nodeKey: targetNode.nodeKey,
              hostId: host.hostId,
              serviceId: okService.serviceId,
              serviceName: okService.name,
            },
            // Non-member should be dropped on save
            {
              nodeKey: 'non-member-key',
              hostId: host.hostId,
              serviceId: okService.serviceId,
              serviceName: okService.name,
            },
          ],
        },
      ],
    });
    expect(saved.statusCode).toBe(200);
    const savedDiagram = saved.json<EnvironmentDiagramResponse>();
    const savedPool = savedDiagram.redundancyGroups.find((g) => g.id === poolId)!;
    expect(savedPool.serviceChecks).toEqual([
      {
        nodeKey: targetNode.nodeKey,
        hostId: host.hostId,
        serviceId: okService.serviceId,
        serviceName: okService.name,
      },
    ]);
    const poolHealth = savedDiagram.health.groups.find((g) => g.id === poolId)!;
    expect(poolHealth).toMatchObject({
      totalCriticalMembers: 1,
      status: okService.status,
    });

    // Reset clears serviceChecks
    const afterReset = (
      await admin('PUT', envUrl, {
        ...savePayload(savedDiagram),
        wasReset: true,
      })
    ).json<EnvironmentDiagramResponse>();
    const resetPool = afterReset.redundancyGroups.find((g) => g.id === poolId);
    expect(resetPool?.serviceChecks ?? []).toEqual([]);
  });
});
