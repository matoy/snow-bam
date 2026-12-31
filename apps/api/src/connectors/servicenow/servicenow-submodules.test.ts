import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ServiceNowConfigSchema,
  resolveEffectiveCmdbSchema,
  CmdbRelationRuleSchema,
  type CmdbRelationRule,
  type ServiceNowConfig,
} from '@snow-bam/shared';

const requestWithTlsMock = vi.fn();

vi.mock('../../security/http-client.js', () => ({
  formatHttpError: (err: unknown) => (err instanceof Error ? err.message : String(err)),
  requestWithTls: (...args: unknown[]) => requestWithTlsMock(...args),
}));

import { SnowHttpClient } from './client.js';
import {
  buildCiSysparmFields,
  buildRulesByType,
  buildSnowDeepLink,
  deduplicateRelations,
  mapSnowRecord,
  relationMatchesClassFilters,
} from './mapper.js';
import {
  listUpcomingChangeRequests,
  lookupChangeRequest,
  mapChangeRecord,
  resolveBusinessServiceStakeholders,
  resolveItOwner,
} from './change-requests.js';
import { HttpStatusError } from './utils.js';
import { LiveSnowConnector } from './live.js';

function makeSnowConfig(overrides: Partial<ServiceNowConfig> = {}): ServiceNowConfig {
  return ServiceNowConfigSchema.parse({
    instanceUrl: 'https://acme.service-now.com',
    authMode: 'basic',
    username: 'svc_bam',
    ...overrides,
  });
}

function mockJsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe('SnowHttpClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends Basic auth header on tableGet and parses results', async () => {
    requestWithTlsMock.mockResolvedValueOnce(
      mockJsonResponse(200, { result: [{ sys_id: { value: '1' } }] }),
    );
    const client = new SnowHttpClient('https://acme.service-now.com', makeSnowConfig(), {
      password: 'pw',
      clientSecret: null,
    });
    const rows = await client.tableGet('cmdb_ci', { sysparm_limit: '1' });
    expect(rows).toHaveLength(1);
    const [, opts] = requestWithTlsMock.mock.calls[0] as [
      string,
      { headers: Record<string, string> },
    ];
    expect(opts.headers.Authorization).toBe(
      `Basic ${Buffer.from('svc_bam:pw').toString('base64')}`,
    );
  });

  it('fetches and caches OAuth2 bearer token and throws on token error', async () => {
    const client = new SnowHttpClient(
      'https://acme.service-now.com',
      makeSnowConfig({ authMode: 'oauth2_client_credentials', clientId: 'cid' }),
      { password: null, clientSecret: 'csec' },
    );
    requestWithTlsMock
      .mockResolvedValueOnce(mockJsonResponse(200, { access_token: 'tok-123', expires_in: 3600 }))
      .mockResolvedValueOnce(mockJsonResponse(200, { result: [{ sys_id: 'a' }] }))
      .mockResolvedValueOnce(mockJsonResponse(200, { result: [{ sys_id: 'b' }] }));

    await client.tableGet('cmdb_ci', {});
    await client.tableGet('cmdb_ci', {});
    expect(requestWithTlsMock).toHaveBeenCalledTimes(3); // 1 token + 2 table gets (cached)

    const failingClient = new SnowHttpClient(
      'https://acme.service-now.com',
      makeSnowConfig({ authMode: 'oauth2_client_credentials', clientId: 'cid' }),
      { password: null, clientSecret: 'bad' },
    );
    requestWithTlsMock.mockResolvedValueOnce(mockJsonResponse(401, { error: 'invalid_client' }));
    await expect(failingClient.tableGet('cmdb_ci', {})).rejects.toThrow(/OAuth2 token/i);
  });

  it('throws HttpStatusError on non-OK tableGet and paginates tableGetAll', async () => {
    const client = new SnowHttpClient('https://acme.service-now.com', makeSnowConfig(), {
      password: 'pw',
      clientSecret: null,
    });
    requestWithTlsMock.mockResolvedValueOnce(mockJsonResponse(403, {}));
    await expect(client.tableGet('cmdb_ci', {})).rejects.toBeInstanceOf(HttpStatusError);

    requestWithTlsMock
      .mockResolvedValueOnce(mockJsonResponse(200, { result: [{ id: 1 }, { id: 2 }] }))
      .mockResolvedValueOnce(mockJsonResponse(200, { result: [{ id: 3 }] }));
    const all = await client.tableGetAll('cmdb_ci', {}, 2, 10);
    expect(all).toHaveLength(3);
  });
});

describe('ServiceNow mapper helpers', () => {
  const cfg = makeSnowConfig();
  const schema = resolveEffectiveCmdbSchema(cfg);

  it('builds deep links, sysparm fields, and maps records with normalization', () => {
    expect(buildSnowDeepLink('https://acme.service-now.com', 'cmdb_ci_server', 'abc')).toBe(
      'https://acme.service-now.com/nav_to.do?uri=cmdb_ci_server.do%3Fsys_id%3Dabc',
    );
    const fields = buildCiSysparmFields(cfg);
    expect(fields).toContain('sys_id');
    expect(fields).toContain('u_it_domain');
    expect(fields).toContain('u_business_criticality');

    const item = mapSnowRecord(
      {
        sys_id: { value: 's1', display_value: 's1' },
        sys_class_name: { value: 'cmdb_ci_linux_server', display_value: 'Linux Server' },
        name: { value: 'srv-01', display_value: 'srv-01' },
        fqdn: { value: 'srv-01.corp.local', display_value: 'srv-01.corp.local' },
        u_business_criticality: { value: '-- none --', display_value: '-- none --' },
        'owned_by.email': { value: 'owner@corp.local', display_value: 'owner@corp.local' },
        environment: { value: 'Production', display_value: 'Production' },
      },
      'cmdb_ci',
      'https://acme.service-now.com',
      cfg,
      schema,
    );
    expect(item.businessCriticality).toBeNull();
    expect(item.ownedByEmail).toBe('owner@corp.local');
    expect(item.environmentName).toBe('Production');
    expect(item.snowDeepLink).toContain('cmdb_ci_linux_server');
  });

  it('matches relation class filters, groups rules, and deduplicates relations', () => {
    const parent = mapSnowRecord(
      { sys_id: 'p1', sys_class_name: 'cmdb_ci_business_app', name: 'App' },
      'cmdb_ci_business_app',
      'https://acme.service-now.com',
      cfg,
      schema,
    );
    const child = mapSnowRecord(
      { sys_id: 'c1', sys_class_name: 'cmdb_ci_linux_server', name: 'Server' },
      'cmdb_ci_linux_server',
      'https://acme.service-now.com',
      cfg,
      schema,
    );
    const items = new Map([
      ['p1', parent],
      ['c1', child],
    ]);
    const rel = { parentSysId: 'p1', childSysId: 'c1', relationType: 'Depends on::Used by' };

    expect(relationMatchesClassFilters(rel, items, [])).toBe(true);
    expect(
      relationMatchesClassFilters({ ...rel, childSysId: 'missing' }, items, [
        {
          id: 'r1',
          enabled: true,
          relationType: 'Depends on::Used by',
          direction: 'parent_to_child',
          fromClasses: ['cmdb_ci_business_app'],
          toClasses: ['cmdb_ci_linux_server'],
        } as CmdbRelationRule,
      ]),
    ).toBe(false);

    const p2c = CmdbRelationRuleSchema.parse({
      id: 'r1',
      enabled: true,
      relationType: 'Depends on::Used by',
      direction: 'parent_to_child',
      fromClasses: ['cmdb_ci_business_app'],
      toClasses: ['cmdb_ci_linux_server'],
      label: 'p2c',
      role: 'environment_to_component',
    });
    const c2p = CmdbRelationRuleSchema.parse({
      id: 'r2',
      enabled: true,
      relationType: 'Depends on::Used by',
      direction: 'child_to_parent',
      fromClasses: ['cmdb_ci_linux_server'],
      toClasses: ['cmdb_ci_business_app'],
      label: 'c2p',
      role: 'environment_to_component',
    });
    const bidi = CmdbRelationRuleSchema.parse({
      id: 'r3',
      enabled: true,
      relationType: 'Depends on::Used by',
      direction: 'both',
      fromClasses: ['cmdb_ci_linux_server'],
      toClasses: ['cmdb_ci_business_app'],
      label: 'bidi',
      role: 'environment_to_component',
    });
    expect(relationMatchesClassFilters(rel, items, [p2c])).toBe(true);
    expect(relationMatchesClassFilters(rel, items, [c2p])).toBe(true);
    expect(relationMatchesClassFilters(rel, items, [bidi])).toBe(true);

    const grouped = buildRulesByType([p2c, c2p]);
    expect(grouped.get('Depends on::Used by')).toHaveLength(2);
    expect(deduplicateRelations([rel, rel])).toHaveLength(1);
  });
});

describe('ServiceNow change requests & owner resolution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function makeClient() {
    return new SnowHttpClient('https://acme.service-now.com', makeSnowConfig(), {
      password: 'pw',
      clientSecret: null,
    });
  }

  it('maps approved vs rejected changes, lists upcoming, and looks up CHG', async () => {
    const client = makeClient();
    const approved = mapChangeRecord(
      {
        sys_id: { value: 'c1' },
        number: { display_value: 'CHG001', value: 'CHG001' },
        short_description: { display_value: 'Patch' },
        approval: { value: 'approved', display_value: 'Approved' },
        state: { value: 'scheduled', display_value: 'Scheduled' },
        start_date: { value: '2026-12-25 10:00:00' },
        end_date: { value: '2026-12-25 12:00:00' },
      },
      client,
    );
    expect(approved.isApproved).toBe(true);
    expect(approved.rejectionReason).toBeNull();

    const rejected = mapChangeRecord(
      {
        sys_id: 'c2',
        number: 'CHG002',
        approval: 'rejected',
        state: 'new',
      },
      client,
    );
    expect(rejected.isApproved).toBe(false);
    expect(rejected.rejectionReason).toMatch(/not approved/i);

    requestWithTlsMock.mockResolvedValueOnce(
      mockJsonResponse(200, {
        result: [
          { sys_id: 'c1', number: 'CHG001', approval: 'approved', state: 'Scheduled' },
          { sys_id: 'c2', number: 'CHG002', approval: 'requested', state: 'Assess' },
        ],
      }),
    );
    const list = await listUpcomingChangeRequests(client, 10);
    expect(list).toHaveLength(1);
    expect(list[0]?.number).toBe('CHG001');

    requestWithTlsMock.mockResolvedValueOnce(mockJsonResponse(200, { result: [] }));
    expect(await lookupChangeRequest(client, 'chg999')).toBeNull();

    requestWithTlsMock.mockResolvedValueOnce(
      mockJsonResponse(200, {
        result: [{ sys_id: 'c1', number: 'CHG001', approval: 'approved', state: 'Scheduled' }],
      }),
    );
    expect((await lookupChangeRequest(client, 'chg001'))?.number).toBe('CHG001');
  });

  it('resolves IT owner across levels with fallback and sanitizes invalid field names', async () => {
    const client = makeClient();

    // business_service_then_app where service has name but no email -> falls back to app email
    requestWithTlsMock
      .mockResolvedValueOnce(
        mockJsonResponse(200, {
          result: [{ owned_by: { display_value: 'Svc Owner' } }],
        }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse(200, {
          result: [
            {
              it_application_owner: { display_value: 'App Owner' },
              'it_application_owner.email': { display_value: 'app-owner@corp.local' },
              'it_application_owner.name': { display_value: 'App Owner Full' },
            },
          ],
        }),
      );
    const owner = await resolveItOwner(client, 'app-1', 'svc-1', 'business_service_then_app', {
      businessAppField: 'it_application_owner',
      businessServiceField: 'bad field!!',
    });
    expect(owner).toEqual({
      name: 'App Owner Full',
      email: 'app-owner@corp.local',
      fromLevel: 'business_app',
      fromField: 'it_application_owner',
    });

    // .email suffix field & partial fallback when no email anywhere
    requestWithTlsMock.mockResolvedValueOnce(
      mockJsonResponse(200, {
        result: [{ 'owned_by.email': 'direct@corp.local', 'owned_by.name': 'Direct' }],
      }),
    );
    expect(
      await resolveItOwner(client, 'app-1', null, 'business_app_then_service', 'owned_by.email'),
    ).toEqual({
      name: 'Direct',
      email: 'direct@corp.local',
      fromLevel: 'business_app',
      fromField: 'owned_by.email',
    });

    expect(await resolveItOwner(client, null, null, 'business_service', 'owned_by')).toEqual({
      name: null,
      email: null,
      fromLevel: 'none',
      fromField: 'owned_by',
    });
  });

  it('resolves and deduplicates valid Business Service stakeholder emails', async () => {
    const client = makeClient();
    expect(await resolveBusinessServiceStakeholders(client, null, 'stakeholders')).toEqual([]);

    requestWithTlsMock.mockResolvedValueOnce(
      mockJsonResponse(200, {
        result: [
          {
            stakeholders:
              'Alice@Corp.local, not-an-email; bob@corp.local alice@corp.local\ncarol@corp.local',
          },
        ],
      }),
    );
    expect(await resolveBusinessServiceStakeholders(client, 'bs-1', 'stakeholders')).toEqual([
      'alice@corp.local',
      'bob@corp.local',
      'carol@corp.local',
    ]);

    requestWithTlsMock.mockResolvedValueOnce(mockJsonResponse(200, { result: [] }));
    expect(await resolveBusinessServiceStakeholders(client, 'bs-2', 'stakeholders')).toEqual([]);
  });
});

describe('LiveSnowConnector basics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects invalid instanceUrl and builds deep links', () => {
    expect(
      () =>
        new LiveSnowConnector(makeSnowConfig({ instanceUrl: 'javascript:bad' }), {
          password: 'pw',
          clientSecret: null,
        }),
    ).toThrow(/Invalid or missing ServiceNow/i);

    const conn = new LiveSnowConnector(makeSnowConfig(), { password: 'pw', clientSecret: null });
    expect(conn.buildDeepLink('cmdb_ci_business_app', 'id-1')).toContain('id-1');
  });

  it('runs testConnection success/failure and filters retired apps in listBusinessApps', async () => {
    const conn = new LiveSnowConnector(makeSnowConfig(), { password: 'pw', clientSecret: null });
    requestWithTlsMock.mockResolvedValueOnce(
      mockJsonResponse(200, { result: [{ sys_id: 'a1' }, { sys_id: 'a2' }] }),
    );
    expect(await conn.testConnection()).toEqual({
      ok: true,
      message: 'Successfully connected to ServiceNow Table API',
      sampleCount: 2,
    });

    requestWithTlsMock.mockRejectedValueOnce(new Error('SNOW unreachable'));
    expect(await conn.testConnection()).toEqual({ ok: false, message: 'SNOW unreachable' });

    requestWithTlsMock.mockResolvedValueOnce(
      mockJsonResponse(200, {
        result: [
          {
            sys_id: 'a1',
            name: 'Active App',
            operational_status: { value: '1', display_value: 'Operational' },
          },
          {
            sys_id: 'a2',
            name: 'Retired App',
            operational_status: { value: '6', display_value: 'Retired' },
          },
        ],
      }),
    );
    const apps = await conn.listBusinessApps();
    expect(apps).toHaveLength(1);
    expect(apps[0]?.name).toBe('Active App');
  });

  it('fetches full catalog graph, single app graph, and searches CIs with netgear/service enrichment', async () => {
    const conn = new LiveSnowConnector(makeSnowConfig(), { password: 'pw', clientSecret: null });
    requestWithTlsMock.mockImplementation(async (url: string) => {
      if (url.includes('/cmdb_ci_business_app?')) {
        return mockJsonResponse(200, {
          result: [{ sys_id: 'app-1', name: 'E-Com', operational_status: '1' }],
        });
      }
      if (url.includes('/cmdb_rel_ci?')) {
        if (url.includes('parentINapp-1')) {
          return mockJsonResponse(200, {
            result: [
              { parent: 'app-1', child: 'env-1', type: { display_value: 'Depends on::Used by' } },
            ],
          });
        }
        if (url.includes('parentINenv-1')) {
          return mockJsonResponse(200, {
            result: [
              { parent: 'env-1', child: 'net-1', type: { display_value: 'Depends on::Used by' } },
            ],
          });
        }
        return mockJsonResponse(200, { result: [] });
      }
      if (url.includes('/cmdb_ci_netgear?')) {
        return mockJsonResponse(200, {
          result: [{ sys_id: 'net-1', device_type: 'Switch', is_stack: 'true' }],
        });
      }
      if (url.includes('/cmdb_ci_service?')) {
        return mockJsonResponse(200, {
          result: [{ sys_id: 'env-1', used_for: 'Production' }],
        });
      }
      if (url.includes('/cmdb_ci?')) {
        return mockJsonResponse(200, {
          result: [
            {
              sys_id: 'env-1',
              sys_class_name: 'cmdb_ci_service',
              name: 'E-Com Prod',
              operational_status: '1',
            },
            {
              sys_id: 'net-1',
              sys_class_name: 'cmdb_ci_netgear',
              name: 'sw-core-01',
              operational_status: '1',
            },
          ],
        });
      }
      return mockJsonResponse(200, { result: [] });
    });

    const progressSteps: number[] = [];
    const full = await conn.fetchFullCatalogGraph((p) => {
      progressSteps.push(p.percent);
    });
    expect(full.apps).toHaveLength(1);
    expect(progressSteps.length).toBeGreaterThanOrEqual(4);

    const appGraph = await conn.fetchAppGraph('app-1');
    expect(appGraph?.businessApp.sysId).toBe('app-1');

    const hits = await conn.searchCIs('sw-core^=test', 10);
    expect(hits.some((h) => h.sysId === 'net-1')).toBe(true);
    expect((await conn.searchCIs('', 5)).length).toBeGreaterThanOrEqual(1);

    requestWithTlsMock.mockResolvedValueOnce(
      mockJsonResponse(200, { result: [{ sys_id: 'ret', operational_status: '6' }] }),
    );
    expect(await conn.fetchAppGraph('ret')).toBeNull();
  });

  it('LiveSnowConnector.fetchDirectChildren returns 1-level active children matching component rules', async () => {
    const conn = new LiveSnowConnector(makeSnowConfig(), { password: 'pw', clientSecret: null });
    const poolId = '11111111111111111111111111111111';
    const srvId = '22222222222222222222222222222222';
    const retiredId = '33333333333333333333333333333333';

    requestWithTlsMock.mockImplementation(async (url: string) => {
      if (url.includes('/cmdb_ci?')) {
        return mockJsonResponse(200, {
          result: url.includes(poolId)
            ? [
                {
                  sys_id: poolId,
                  sys_class_name: 'cmdb_ci_lb_pool',
                  name: 'pool-01',
                  operational_status: '1',
                },
              ]
            : [
                {
                  sys_id: srvId,
                  sys_class_name: 'cmdb_ci_server',
                  name: 'srv-01',
                  operational_status: '1',
                },
                {
                  sys_id: retiredId,
                  sys_class_name: 'cmdb_ci_server',
                  name: 'srv-old',
                  operational_status: '6',
                },
              ],
        });
      }
      if (url.includes('/cmdb_rel_ci?')) {
        return mockJsonResponse(200, {
          result: [
            {
              parent: { value: poolId },
              child: { value: srvId },
              type: { display_value: 'Depends on::Used by' },
            },
            {
              parent: { value: poolId },
              child: { value: retiredId },
              type: { display_value: 'Depends on::Used by' },
            },
          ],
        });
      }
      return mockJsonResponse(200, { result: [] });
    });

    expect(await conn.fetchDirectChildren('not-a-sys-id')).toEqual({ children: [], relations: [] });
    const res = await conn.fetchDirectChildren(poolId);
    expect(res.children.map((c) => c.sysId)).toEqual([srvId]);
    expect(res.relations).toEqual([
      { parentSysId: poolId, childSysId: srvId, relationType: 'Depends on::Used by' },
    ]);
  });
});
