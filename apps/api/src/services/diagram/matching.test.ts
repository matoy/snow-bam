import {
  CentreonConfigSchema,
  LB_REFERENCE_CLASS_FIELD,
  type CentreonBinding,
  type CentreonServiceCheck,
  type DiagramMonitoringRules,
  type HealthStatus,
} from '@snow-bam/shared';
import { describe, expect, it } from 'vitest';
import {
  autoMatchHost,
  buildCentreonCacheIndex,
  buildComponentHealth,
  type CacheRow,
} from './matching.js';

const config = CentreonConfigSchema.parse({});
const automatic: CentreonBinding = {
  mode: 'auto',
  hostId: null,
  hostName: null,
  serviceIds: [],
  serviceNames: [],
};
const name = 'prod_app_iapp_vs';
const path = `Vserver-/Common/prod_app_iapp.app/${name}`;
const node = {
  name,
  sysClassName: 'cmdb_ci_lb_service',
  fqdn: null,
  ipAddress: null,
  attributes: { [LB_REFERENCE_CLASS_FIELD]: 'cmdb_ci_netgear' },
};

function host(
  hostId: number,
  status: HealthStatus,
  checkName = path,
  options: { downtime?: boolean; age?: number } = {},
): CacheRow {
  const hostName = `f5-${hostId}`;
  return {
    id: `${hostId}`,
    hostId,
    hostName,
    hostAlias: null,
    hostAddress: null,
    hostStatus: 'CRITICAL',
    inDowntime: false,
    acknowledged: false,
    output: '',
    deepLink: null,
    lastSyncedAt: new Date(Date.now() - (options.age ?? 0)),
    servicesJson: [
      {
        hostId,
        hostName,
        serviceId: 7,
        name: checkName,
        status,
        output: '',
        inDowntime: options.downtime ?? false,
        acknowledged: false,
        lastCheck: null,
        deepLink: null,
      },
    ],
  };
}

function evaluate(
  hosts: CacheRow[],
  binding = automatic,
  source = node,
  rules?: DiagramMonitoringRules,
) {
  return buildComponentHealth(
    source,
    binding,
    buildCentreonCacheIndex(hosts, config.autoMatch),
    config,
    false,
    rules,
  );
}

describe('LB service correlation', () => {
  it('combines checks by exact name across hosts without using the host status', () => {
    const result = evaluate([host(1, 'OK'), host(2, 'CRITICAL'), host(3, 'CRITICAL', `${path}-2`)]);
    expect(result).toMatchObject({
      status: 'WARNING',
      degraded: true,
      matchedBy: 'auto_lb_services',
      lbMatch: { profile: 'network', target: path },
    });
    expect(result.services.map(({ hostId, serviceId }) => [hostId, serviceId])).toEqual([
      [1, 7],
      [2, 7],
    ]);
    expect(evaluate([host(1, 'CRITICAL'), host(2, 'CRITICAL')]).status).toBe('CRITICAL');
    expect(evaluate([host(1, 'OK'), host(2, 'OK')]).status).toBe('OK');
  });

  it('flags distinct paths and gives precedence to the manually selected host/service pair', () => {
    const otherPath = `Vserver-/Other/${name}`;
    const hosts = [host(1, 'CRITICAL'), host(2, 'OK', otherPath)];
    expect(evaluate(hosts)).toMatchObject({
      status: 'UNKNOWN',
      ambiguousServicePaths: [path, otherPath],
      services: [],
    });
    expect(
      evaluate(hosts, {
        ...automatic,
        mode: 'services',
        checkTargets: [{ hostId: 2, serviceId: 7, hostName: 'f5-2', name: otherPath }],
      }),
    ).toMatchObject({ status: 'OK', matchedBy: 'manual_services', services: [{ hostId: 2 }] });
    expect(evaluate(hosts, { ...automatic, mode: 'none' }).status).toBe('UNMONITORED');
    const rules = {
      ...config.diagramMonitoring,
      network: { ...config.diagramMonitoring.network, pathPrefix: '/Other/' },
    };
    expect(evaluate(hosts, automatic, node, rules)).toMatchObject({
      status: 'OK',
      services: [{ hostId: 2 }],
    });
  });

  it('does not count downtime or stale checks as evidence of a service outage', () => {
    const result = evaluate([
      host(1, 'CRITICAL', path, { downtime: true }),
      host(2, 'CRITICAL', path, { age: 3 * config.pollingIntervalSeconds * 1000 }),
      host(3, 'UNKNOWN'),
    ]);
    expect(result.status).toBe('UNKNOWN');
    expect(result.services.find(({ hostId }) => hostId === 2)?.status).toBe('UNKNOWN');
  });

  it('reflects check status while keeping inDowntime when all LB checks are in downtime', () => {
    expect(
      evaluate([host(1, 'OK', path, { downtime: true }), host(2, 'OK', path, { downtime: true })]),
    ).toMatchObject({ status: 'OK', degraded: false, inDowntime: true });
    expect(
      evaluate([
        host(1, 'OK', path, { downtime: true }),
        host(2, 'CRITICAL', path, { downtime: true }),
      ]),
    ).toMatchObject({ status: 'WARNING', degraded: true, inDowntime: true });
    expect(
      evaluate([
        host(1, 'CRITICAL', path, { downtime: true }),
        host(2, 'CRITICAL', path, { downtime: true }),
      ]),
    ).toMatchObject({ status: 'CRITICAL', degraded: false, inDowntime: true });
  });

  it.each([
    ['lb-internal-prod-01', 'web-lb-rule-https'],
    ['agw-prod-01', 'rule-app-https'],
  ])('binds %s to an exact shared host and its checks', (hostName, rule) => {
    const source = {
      ...node,
      name: `${hostName}/${rule}`,
      attributes: { [LB_REFERENCE_CLASS_FIELD]: 'cmdb_ci_cmp_resource' },
    };
    const shared = { ...host(1, 'WARNING', 'Probe'), hostName, hostStatus: 'OK' };
    const aliasOnly = { ...host(2, 'CRITICAL'), hostAlias: hostName };
    expect(evaluate([aliasOnly, shared], automatic, source)).toMatchObject({
      hostId: 1,
      hostName,
      matchedBy: 'auto_shared_host',
      status: 'WARNING',
      lbMatch: { profile: 'cloud', target: hostName },
      services: [{ name: 'Probe' }],
    });
    expect(evaluate([aliasOnly], automatic, source).lbMatch?.issue).toBe('no_match');
    expect(evaluate([shared, { ...aliasOnly, hostName }], automatic, source)).toMatchObject({
      hostId: null,
      status: 'UNKNOWN',
      lbMatch: { issue: 'ambiguous' },
    });
    const overridden = {
      ...config.diagramMonitoring,
      cloud: { ...config.diagramMonitoring.cloud, separator: ':' },
    };
    expect(evaluate([shared], automatic, source, overridden).lbMatch?.issue).toBe('invalid_name');
    expect(
      evaluate([shared], { ...automatic, mode: 'host', hostId: 1 }, source, overridden).matchedBy,
    ).toBe('manual_host');
  });

  it('does not guess an equipment profile from the name when the reference is missing', () => {
    expect(
      evaluate([host(1, 'OK')], automatic, {
        ...node,
        attributes: { [LB_REFERENCE_CLASS_FIELD]: '' },
      }),
    ).toMatchObject({ hostId: null, services: [], lbMatch: { issue: 'missing_reference' } });
  });
});

describe('service deep links', () => {
  const linked = { ...config, baseUrl: 'https://centreon.example.com/centreon' };
  const run = (source: Parameters<typeof buildComponentHealth>[0], cacheHost: CacheRow) =>
    buildComponentHealth(
      source,
      { ...automatic, mode: 'host', hostId: cacheHost.hostId },
      buildCentreonCacheIndex([cacheHost], linked.autoMatch),
      linked,
    );

  it('keeps per-service links for LB services only, while every host keeps its own link', () => {
    const lb = run(node, host(1, 'OK'));
    expect(lb.services[0]?.deepLink).toMatch(/^https:\/\/centreon\.example\.com/);

    const server = run({ ...node, sysClassName: 'cmdb_ci_server' }, host(1, 'OK'));
    expect(server.deepLink).toMatch(/^https:\/\/centreon\.example\.com/);
    expect(server.services).toHaveLength(1);
    expect(server.services[0]?.deepLink).toBeNull();
  });
});

function cacheRow(
  hostId: number,
  fields: Partial<CacheRow> = {},
  services: Array<Partial<CentreonServiceCheck>> = [],
): CacheRow {
  const hostName = fields.hostName ?? `host-${hostId}`;
  return {
    id: `${hostId}`,
    hostId,
    hostName,
    hostAlias: null,
    hostAddress: null,
    hostStatus: 'OK',
    inDowntime: false,
    acknowledged: false,
    output: 'host output',
    deepLink: 'stored-host',
    lastSyncedAt: new Date(),
    servicesJson: services.map((service, index) => ({
      hostId,
      hostName,
      serviceId: index + 1,
      name: `svc-${index + 1}`,
      status: 'OK',
      output: '',
      inDowntime: false,
      acknowledged: false,
      lastCheck: null,
      deepLink: 'stored-service',
      ...service,
    })),
    ...fields,
  };
}

const linkedConfig = {
  ...config,
  baseUrl: 'https://c.example.com',
  deepLinkTemplate: '{baseUrl}/h/{hostId}/s/{serviceId}',
};
const server = { name: 'srv', fqdn: null, ipAddress: null, sysClassName: 'cmdb_ci_server' };

describe('automatic host matching', () => {
  const hosts = [
    cacheRow(1, { hostName: 'WEB01.corp.local', hostAddress: '10.0.0.5' }),
    cacheRow(2, { hostName: 'web01' }),
    cacheRow(3, { hostName: 'db', hostAlias: 'DB-ALIAS' }),
    cacheRow(4, { hostName: '10' }),
  ];
  const match = (
    item: { name?: string; fqdn?: string | null; ipAddress?: string | null },
    overrides: Partial<typeof config.autoMatch> = {},
  ) =>
    autoMatchHost({ name: '', fqdn: null, ipAddress: null, ...item }, hosts, {
      ...config.autoMatch,
      ...overrides,
    })?.hostId ?? null;

  it('normalizes FQDNs and case, keeps IP addresses whole and prefers the first host', () => {
    expect(match({ fqdn: '  Web01.other.example ' })).toBe(1);
    expect(match({ ipAddress: '10.0.0.5' })).toBe(1);
    expect(match({ ipAddress: '10.0.0.6' })).toBeNull();
    expect(match({ name: 'db-alias' })).toBe(3);
    expect(match({ name: '   ' })).toBeNull();
  });

  it('follows the configured fields and normalization switches', () => {
    expect(match({ name: 'db', fqdn: 'web01' })).toBe(1);
    expect(match({ name: 'db', fqdn: 'web01' }, { sourceFields: ['name', 'fqdn'] })).toBe(3);
    expect(match({ name: 'db-alias' }, { targetFields: ['name'] })).toBeNull();
    expect(match({ ipAddress: '10.0.0.5' }, { targetFields: ['name', 'alias'] })).toBeNull();
    expect(match({ name: 'web01' }, { caseInsensitive: false })).toBe(2);
    expect(match({ name: 'WEB01' }, { caseInsensitive: false })).toBe(1);
    expect(match({ name: 'web01.corp.local' }, { stripFqdnDomain: false })).toBe(1);
    expect(match({ name: 'web01.elsewhere' }, { stripFqdnDomain: false })).toBeNull();
    expect(match({ name: 'web01' }, { enabled: false })).toBeNull();
  });

  it('only indexes hosts by id when auto-matching is disabled', () => {
    const index = buildCentreonCacheIndex(hosts, { ...config.autoMatch, enabled: false });
    expect([...index.byHostId.keys()]).toEqual([1, 2, 3, 4]);
    expect(index.byToken.size).toBe(0);
    expect(index.byExactHostName.size).toBe(0);
  });

  it('binds plain components through auto-matching', () => {
    const index = buildCentreonCacheIndex(hosts, config.autoMatch);
    expect(
      buildComponentHealth({ ...server, name: 'web01' }, automatic, index, config),
    ).toMatchObject({ hostId: 1, matchedBy: 'auto_match', status: 'OK' });
    expect(buildComponentHealth(server, automatic, index, config)).toMatchObject({
      hostId: null,
      status: 'UNMONITORED',
      matchedBy: 'none',
      services: [],
    });
  });
});

describe('host and service bindings', () => {
  const lbNode = { ...server, sysClassName: 'cmdb_ci_lb_service' };
  const row = cacheRow(5, { lastSyncedAt: new Date('2026-01-01T00:00:00Z') }, [
    { status: 'OK' },
    { status: 'CRITICAL', inDowntime: true, acknowledged: true },
  ]);
  const hostBinding: CentreonBinding = {
    ...automatic,
    mode: 'host',
    hostId: 5,
    hostName: 'host-5',
  };
  const run = (
    source: Parameters<typeof buildComponentHealth>[0],
    binding = hostBinding,
    rows = [row],
    cfg = linkedConfig,
    includeDeepLinks = true,
  ) =>
    buildComponentHealth(
      source,
      binding,
      buildCentreonCacheIndex(rows, cfg.autoMatch),
      cfg,
      includeDeepLinks,
    );

  it('rolls host and service states up for a manual host', () => {
    expect(run(server)).toEqual({
      status: 'CRITICAL',
      hostId: 5,
      hostName: 'host-5',
      hostStatus: 'OK',
      output: 'host output',
      inDowntime: true,
      acknowledged: true,
      matchedBy: 'manual_host',
      services: [
        expect.objectContaining({ serviceId: 1, deepLink: null }),
        expect.objectContaining({ serviceId: 2, deepLink: null }),
      ],
      lastSyncedAt: '2026-01-01T00:00:00.000Z',
      deepLink: 'https://c.example.com/centreon/h/5/s/',
    });
    const flagged = cacheRow(6, { hostStatus: 'WARNING', inDowntime: true, acknowledged: true }, [
      { status: 'OK' },
    ]);
    expect(run(server, { ...hostBinding, hostId: 6 }, [flagged])).toMatchObject({
      status: 'WARNING',
      inDowntime: true,
      acknowledged: true,
    });
    const clean = cacheRow(7, {}, [{ status: 'OK' }]);
    expect(run(server, { ...hostBinding, hostId: 7 }, [clean])).toMatchObject({
      status: 'OK',
      inDowntime: false,
      acknowledged: false,
    });
  });

  it('ignores the host state when specific services are selected', () => {
    const noisy = { ...row, hostStatus: 'CRITICAL', inDowntime: true, acknowledged: true };
    expect(
      run(server, { ...hostBinding, mode: 'services', serviceIds: [1] }, [noisy]),
    ).toMatchObject({
      status: 'OK',
      inDowntime: false,
      acknowledged: false,
      matchedBy: 'manual_services',
      services: [{ serviceId: 1 }],
    });
    expect(run(server, { ...hostBinding, mode: 'services' }, [noisy]).services).toHaveLength(2);
    expect(run(server, { ...hostBinding, hostId: 99, hostName: 'gone' })).toMatchObject({
      status: 'UNMONITORED',
      hostId: 99,
      hostName: 'gone',
      matchedBy: 'manual_host',
      services: [],
    });
  });

  it('builds fresh links only when requested and configured', () => {
    expect(run(lbNode).services.map(({ deepLink }) => deepLink)).toEqual([
      'https://c.example.com/centreon/h/5/s/1',
      'https://c.example.com/centreon/h/5/s/2',
    ]);
    const stored = {
      deepLink: 'stored-host',
      services: [{ deepLink: 'stored-service' }, { deepLink: 'stored-service' }],
    };
    expect(run(lbNode, hostBinding, [row], linkedConfig, false)).toMatchObject(stored);
    expect(run(lbNode, hostBinding, [row], { ...linkedConfig, baseUrl: '  ' })).toMatchObject(
      stored,
    );
  });
});

describe('manual service targets', () => {
  const targets = (...pairs: Array<[number, number]>): CentreonBinding => ({
    ...automatic,
    mode: 'services',
    checkTargets: pairs.map(([hostId, serviceId]) => ({
      hostId,
      serviceId,
      hostName: `host-${hostId}`,
      name: `svc-${serviceId}`,
    })),
  });
  const ago = (ms: number) => new Date(Date.now() - ms);
  const stale = 3 * config.pollingIntervalSeconds * 1000;
  const run = (
    rows: CacheRow[],
    binding: CentreonBinding,
    source: Parameters<typeof buildComponentHealth>[0] = node,
    includeDeepLinks = true,
  ) =>
    buildComponentHealth(
      source,
      binding,
      buildCentreonCacheIndex(rows, linkedConfig.autoMatch),
      linkedConfig,
      includeDeepLinks,
    );
  const single = (status: HealthStatus, extra: Partial<CentreonServiceCheck> = {}, age = 0) => ({
    service: { status, ...extra },
    age,
  });
  const rows = (...checks: Array<ReturnType<typeof single>>) =>
    checks.map(({ service, age }, index) =>
      cacheRow(index + 1, { lastSyncedAt: ago(age) }, [service]),
    );
  const all = (count: number) =>
    targets(...Array.from({ length: count }, (_, index): [number, number] => [index + 1, 1]));

  it('reports unresolved targets as unknown', () => {
    expect(run(rows(single('OK')), targets([1, 9], [2, 1]))).toMatchObject({
      status: 'UNKNOWN',
      degraded: false,
      services: [],
      lastSyncedAt: null,
      inDowntime: false,
      hostId: null,
      deepLink: null,
      matchedBy: 'manual_services',
    });
  });

  it('flags downtime only when every expected check is fresh and in downtime', () => {
    const downtime = { inDowntime: true };
    expect(run(rows(single('CRITICAL', downtime), single('OK', downtime)), all(2))).toMatchObject({
      status: 'WARNING',
      degraded: true,
      inDowntime: true,
    });
    expect(run(rows(single('OK', downtime), single('OK', downtime)), all(2))).toMatchObject({
      status: 'OK',
      degraded: false,
      inDowntime: true,
    });
    expect(
      run(rows(single('CRITICAL', downtime), single('CRITICAL', downtime)), all(2)),
    ).toMatchObject({
      status: 'CRITICAL',
      degraded: false,
      inDowntime: true,
    });
    expect(
      run(rows(single('UNKNOWN', downtime), single('UNKNOWN', downtime)), all(2)),
    ).toMatchObject({
      status: 'UNKNOWN',
      degraded: false,
      inDowntime: true,
    });
    expect(run(rows(single('CRITICAL', downtime), single('OK')), all(2))).toMatchObject({
      status: 'WARNING',
      degraded: true,
      inDowntime: false,
    });
    expect(
      run(rows(single('CRITICAL', downtime), single('OK', downtime, stale)), all(2)),
    ).toMatchObject({
      status: 'UNKNOWN',
      inDowntime: false,
    });
  });

  it('treats problems as acknowledged only when all of them are', () => {
    const ack = { acknowledged: true };
    expect(run(rows(single('CRITICAL', ack), single('OK')), all(2))).toMatchObject({
      status: 'WARNING',
      degraded: true,
      acknowledged: true,
    });
    expect(run(rows(single('WARNING', ack), single('CRITICAL', ack)), all(2)).acknowledged).toBe(
      true,
    );
    expect(run(rows(single('CRITICAL'), single('OK')), all(2)).acknowledged).toBe(false);
    expect(run(rows(single('OK', ack), single('OK')), all(2))).toMatchObject({
      status: 'OK',
      degraded: false,
      acknowledged: false,
    });
  });

  it('reports the latest fresh sync time and marks stale checks unknown', () => {
    const cache = rows(single('OK', {}, 5000), single('OK', {}, 1000), single('OK', {}, stale));
    const result = run(cache, all(3));
    expect(result.lastSyncedAt).toBe(cache[1]!.lastSyncedAt.toISOString());
    expect(result.services.map(({ status }) => status)).toEqual(['OK', 'OK', 'UNKNOWN']);
  });

  it('links services of LB components only', () => {
    const cache = rows(single('OK'));
    expect(run(cache, all(1)).services[0]?.deepLink).toBe('https://c.example.com/centreon/h/1/s/1');
    expect(run(cache, all(1), node, false).services[0]?.deepLink).toBe('stored-service');
    expect(run(cache, all(1), server).services[0]?.deepLink).toBeNull();
  });
});

describe('LB profile selection', () => {
  const rules = config.diagramMonitoring;
  const lb = (owner: string, name = 'web/rule') => ({
    ...node,
    name,
    attributes: { [LB_REFERENCE_CLASS_FIELD]: owner },
  });
  const shared = cacheRow(1, { hostName: 'web' }, [{ status: 'OK' }]);
  const run = (
    source: ReturnType<typeof lb>,
    monitoring: DiagramMonitoringRules = rules,
    cfg = config,
    hosts = [shared],
  ) =>
    buildComponentHealth(
      source,
      automatic,
      buildCentreonCacheIndex(hosts, cfg.autoMatch),
      cfg,
      false,
      monitoring,
    );

  it('matches the owner class case-insensitively and reports unusable references', () => {
    expect(run(lb('CMDB_CI_CMP_RESOURCE')).lbMatch).toEqual({
      ownerClass: 'CMDB_CI_CMP_RESOURCE',
      profile: 'cloud',
      target: 'web',
    });
    expect(run(lb('cmdb_ci_server'))).toMatchObject({
      status: 'UNMONITORED',
      matchedBy: 'none',
      lbMatch: { issue: 'unsupported_class' },
    });
    const same = { ...rules, cloud: { ...rules.cloud, ownerClass: 'cmdb_ci_netgear' } };
    expect(run(lb('cmdb_ci_netgear'), same)).toMatchObject({
      status: 'UNKNOWN',
      lbMatch: { issue: 'ambiguous' },
    });
    const off = { ...rules, network: { ...rules.network, enabled: false } };
    expect(run(lb('cmdb_ci_netgear'), off).lbMatch?.issue).toBe('disabled');
    const noAuto = { ...config, autoMatch: { ...config.autoMatch, enabled: false } };
    expect(run(lb('cmdb_ci_cmp_resource'), rules, noAuto).lbMatch?.issue).toBe('disabled');
  });

  it.each(['/rule', 'web/', 'web/   ', 'web'])('rejects the cloud name %j', (name) => {
    expect(run(lb('cmdb_ci_cmp_resource', name)).lbMatch?.issue).toBe('invalid_name');
  });

  it('trims cloud and network names before matching', () => {
    expect(run(lb('cmdb_ci_cmp_resource', '  web / rule '))).toMatchObject({
      hostId: 1,
      matchedBy: 'auto_shared_host',
      lbMatch: { target: 'web' },
    });
    expect(run(lb('cmdb_ci_netgear', `  ${name} `), rules, config, [host(1, 'OK')])).toMatchObject({
      matchedBy: 'auto_lb_services',
      lbMatch: { target: path },
    });
    expect(run(lb('cmdb_ci_netgear', ' missing '))).toMatchObject({
      status: 'UNMONITORED',
      lbMatch: { issue: 'no_match', target: 'missing' },
    });
    const otherPrefix = [host(1, 'OK', `Other-/Common/${name}`)];
    expect(run(lb('cmdb_ci_netgear', name), rules, config, otherPrefix).lbMatch?.issue).toBe(
      'no_match',
    );
  });
});
