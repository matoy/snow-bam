import {
  CentreonConfigSchema,
  LB_REFERENCE_CLASS_FIELD,
  type CentreonBinding,
  type DiagramMonitoringRules,
  type HealthStatus,
} from '@snow-bam/shared';
import { describe, expect, it } from 'vitest';
import { buildCentreonCacheIndex, buildComponentHealth, type CacheRow } from './matching.js';

const config = CentreonConfigSchema.parse({});
const automatic: CentreonBinding = {
  mode: 'auto',
  hostId: null,
  hostName: null,
  serviceIds: [],
  serviceNames: [],
};
const name = 'PRD_Y2v23_ws_iApp_vs';
const path = `Vserver-/Common/PRD_Y2v23_ws_iApp.app/${name}`;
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

  it.each([
    ['lbi-bkf-apri-wpr-prd-we-web', 'web-lbi-rule-https'],
    ['agw-inf-plwg-wpr-prd-we-01', 'rule-airflow-dev'],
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
