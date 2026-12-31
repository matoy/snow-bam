import { describe, expect, it } from 'vitest';
import {
  computeHealthRollup,
  computeRedundancyGroupRollup,
  matchesSupervisionFilters,
  normalizeCentreonHostStatus,
  normalizeCentreonServiceStatus,
  rollupApplicationHealth,
  worstStatus,
} from './rollup.js';
import type { HealthStatus, RedundancyGroup, RollupComponentInput } from '../types/health.js';

const POOL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeComp(overrides: Partial<RollupComponentInput>): RollupComponentInput {
  return {
    id: 'c1',
    label: 'Component',
    status: 'OK',
    impact: 'critical',
    inDowntime: false,
    acknowledged: false,
    redundancyGroupId: null,
    isDataInterface: false,
    ...overrides,
  };
}

describe('Health roll-up engine', () => {
  it('normalizes Centreon 26.10 host and service statuses', () => {
    expect(normalizeCentreonHostStatus(0)).toBe('OK');
    expect(normalizeCentreonHostStatus('UP')).toBe('OK');
    expect(normalizeCentreonHostStatus(1)).toBe('CRITICAL');
    expect(normalizeCentreonHostStatus('DOWN')).toBe('CRITICAL');
    expect(normalizeCentreonHostStatus(2)).toBe('UNKNOWN');
    expect(normalizeCentreonHostStatus('UNREACHABLE')).toBe('UNKNOWN');
    expect(normalizeCentreonHostStatus(4)).toBe('UNKNOWN');
    expect(normalizeCentreonHostStatus('down')).toBe('CRITICAL');
    expect(normalizeCentreonHostStatus(99)).toBe('UNMONITORED');

    expect(normalizeCentreonServiceStatus(0)).toBe('OK');
    expect(normalizeCentreonServiceStatus(1)).toBe('WARNING');
    expect(normalizeCentreonServiceStatus(2)).toBe('CRITICAL');
    expect(normalizeCentreonServiceStatus(3)).toBe('UNKNOWN');
    expect(normalizeCentreonServiceStatus('UNKNOWN')).toBe('UNKNOWN');
    expect(normalizeCentreonServiceStatus('ok')).toBe('OK');
    expect(normalizeCentreonServiceStatus('warning')).toBe('WARNING');
    expect(normalizeCentreonServiceStatus('CRITICAL')).toBe('CRITICAL');
    expect(normalizeCentreonServiceStatus('PENDING')).toBe('UNKNOWN');
    expect(normalizeCentreonServiceStatus(42)).toBe('UNMONITORED');
  });

  it('models load-balanced frontends in HA redundancy group (1 down => WARNING degraded, 0 up => CRITICAL)', () => {
    const group: RedundancyGroup = {
      id: POOL_ID,
      name: 'Web Frontends Pool',
      minHealthy: 1,
      color: '#3b82f6',
    };

    // Scenario 1: Load balancer OK, 2/2 frontends OK -> Environment OK
    const healthy = computeHealthRollup(
      [
        makeComp({ id: 'lb', label: 'LB F5', status: 'OK' }),
        makeComp({ id: 'fe1', label: 'FE-01', status: 'OK', redundancyGroupId: POOL_ID }),
        makeComp({ id: 'fe2', label: 'FE-02', status: 'OK', redundancyGroupId: POOL_ID }),
      ],
      [group],
    );
    expect(healthy.status).toBe('OK');
    expect(healthy.degraded).toBe(false);

    // Scenario 2: Load balancer OK, FE-01 CRITICAL, FE-02 OK -> Degraded mode WARNING (NOT CRITICAL!)
    const degraded = computeHealthRollup(
      [
        makeComp({ id: 'lb', label: 'LB F5', status: 'OK' }),
        makeComp({ id: 'fe1', label: 'FE-01', status: 'CRITICAL', redundancyGroupId: POOL_ID }),
        makeComp({ id: 'fe2', label: 'FE-02', status: 'OK', redundancyGroupId: POOL_ID }),
      ],
      [group],
    );
    expect(degraded.status).toBe('WARNING');
    expect(degraded.degraded).toBe(true);
    expect(degraded.groups[0]?.healthyCount).toBe(1);
    expect(degraded.groups[0]?.downCount).toBe(1);
    expect(degraded.groups[0]?.status).toBe('WARNING');

    // Scenario 3: Both frontends down -> CRITICAL outage
    const outage = computeHealthRollup(
      [
        makeComp({ id: 'lb', label: 'LB F5', status: 'OK' }),
        makeComp({ id: 'fe1', label: 'FE-01', status: 'CRITICAL', redundancyGroupId: POOL_ID }),
        makeComp({ id: 'fe2', label: 'FE-02', status: 'CRITICAL', redundancyGroupId: POOL_ID }),
      ],
      [group],
    );
    expect(outage.status).toBe('CRITICAL');
    expect(outage.degraded).toBe(false);

    // Scenario 4: Load balancer itself down (SPOF) -> CRITICAL even if frontends are OK
    const lbDown = computeHealthRollup(
      [
        makeComp({ id: 'lb', label: 'LB F5', status: 'CRITICAL' }),
        makeComp({ id: 'fe1', label: 'FE-01', status: 'OK', redundancyGroupId: POOL_ID }),
        makeComp({ id: 'fe2', label: 'FE-02', status: 'OK', redundancyGroupId: POOL_ID }),
      ],
      [group],
    );
    expect(lbDown.status).toBe('CRITICAL');
  });

  it('respects higher minHealthy quorum', () => {
    const group: RedundancyGroup = {
      id: POOL_ID,
      name: 'App Cluster',
      minHealthy: 2,
      color: '#3b82f6',
    };
    const r = computeRedundancyGroupRollup(group, [
      makeComp({ id: '1', status: 'OK', redundancyGroupId: POOL_ID }),
      makeComp({ id: '2', status: 'CRITICAL', redundancyGroupId: POOL_ID }),
      makeComp({ id: '3', status: 'CRITICAL', redundancyGroupId: POOL_ID }),
    ]);
    expect(r.status).toBe('CRITICAL');
    expect(r.healthyCount).toBe(1);
  });

  it('does not count one shared host twice toward pool quorum', () => {
    const group: RedundancyGroup = {
      id: POOL_ID,
      name: 'Shared host',
      minHealthy: 2,
      color: '#3b82f6',
    };
    const first = makeComp({ id: 'rule-1', sharedHostId: 11 });
    const second = makeComp({ id: 'rule-2', sharedHostId: 11 });
    expect(computeRedundancyGroupRollup(group, [first, second])).toMatchObject({
      healthyCount: 1,
      status: 'WARNING',
      degraded: true,
    });
    expect(
      computeRedundancyGroupRollup(group, [first, { ...second, sharedHostId: 12 }]).status,
    ).toBe('OK');
  });

  it('excludes informational components and data interfaces from roll-up', () => {
    const result = computeHealthRollup([
      makeComp({ id: 'app', status: 'OK', impact: 'critical' }),
      makeComp({ id: 'info', status: 'CRITICAL', impact: 'informational' }),
      makeComp({ id: 'di', status: 'CRITICAL', impact: 'critical', isDataInterface: true }),
    ]);
    expect(result.status).toBe('OK');
    expect(result.counts.total).toBe(2);
    expect(result.counts.informational).toBe(1);
    expect(result.counts.ok).toBe(1);
    expect(result.counts.critical).toBe(0);
  });

  it('supports downtimeSuppressesCritical option', () => {
    const comps = [
      makeComp({ id: 's1', status: 'CRITICAL', inDowntime: true, acknowledged: true }),
      makeComp({ id: 's2', status: 'OK' }),
    ];
    expect(computeHealthRollup(comps, [], { downtimeSuppressesCritical: false }).status).toBe(
      'CRITICAL',
    );
    expect(computeHealthRollup(comps, [], { downtimeSuppressesCritical: true }).status).toBe('OK');
  });

  it('rolls up application health and handles empty arrays', () => {
    expect(worstStatus([])).toBe('UNMONITORED');
    expect(rollupApplicationHealth(['OK', 'WARNING', 'OK'])).toBe('WARNING');
    expect(rollupApplicationHealth(['OK', 'CRITICAL'])).toBe('CRITICAL');
  });

  it('evaluates all 9 combinations of 3-state Downtime and ACK supervision filters', () => {
    const plain = { inDowntime: false, acknowledged: false };
    const dtOnly = { inDowntime: true, acknowledged: false };
    const ackOnly = { inDowntime: false, acknowledged: true };
    const both = { inDowntime: true, acknowledged: true };

    expect(matchesSupervisionFilters(plain, 'all', 'all')).toBe(true);
    expect(matchesSupervisionFilters(dtOnly, 'all', 'all')).toBe(true);
    expect(matchesSupervisionFilters(ackOnly, 'all', 'all')).toBe(true);
    expect(matchesSupervisionFilters(both, 'all', 'all')).toBe(true);

    expect(matchesSupervisionFilters(plain, 'only', 'all')).toBe(false);
    expect(matchesSupervisionFilters(dtOnly, 'only', 'all')).toBe(true);
    expect(matchesSupervisionFilters(ackOnly, 'only', 'all')).toBe(false);
    expect(matchesSupervisionFilters(both, 'only', 'all')).toBe(true);

    expect(matchesSupervisionFilters(plain, 'exclude', 'all')).toBe(true);
    expect(matchesSupervisionFilters(dtOnly, 'exclude', 'all')).toBe(false);
    expect(matchesSupervisionFilters(ackOnly, 'exclude', 'all')).toBe(true);
    expect(matchesSupervisionFilters(both, 'exclude', 'all')).toBe(false);

    expect(matchesSupervisionFilters(plain, 'all', 'only')).toBe(false);
    expect(matchesSupervisionFilters(dtOnly, 'all', 'only')).toBe(false);
    expect(matchesSupervisionFilters(ackOnly, 'all', 'only')).toBe(true);
    expect(matchesSupervisionFilters(both, 'all', 'only')).toBe(true);

    expect(matchesSupervisionFilters(plain, 'all', 'exclude')).toBe(true);
    expect(matchesSupervisionFilters(dtOnly, 'all', 'exclude')).toBe(true);
    expect(matchesSupervisionFilters(ackOnly, 'all', 'exclude')).toBe(false);
    expect(matchesSupervisionFilters(both, 'all', 'exclude')).toBe(false);

    expect(matchesSupervisionFilters(both, 'only', 'only')).toBe(true);
    expect(matchesSupervisionFilters(dtOnly, 'only', 'only')).toBe(false);
    expect(matchesSupervisionFilters(ackOnly, 'only', 'only')).toBe(false);

    expect(matchesSupervisionFilters(dtOnly, 'only', 'exclude')).toBe(true);
    expect(matchesSupervisionFilters(both, 'only', 'exclude')).toBe(false);

    expect(matchesSupervisionFilters(ackOnly, 'exclude', 'only')).toBe(true);
    expect(matchesSupervisionFilters(both, 'exclude', 'only')).toBe(false);

    expect(matchesSupervisionFilters(plain, 'exclude', 'exclude')).toBe(true);
    expect(matchesSupervisionFilters(dtOnly, 'exclude', 'exclude')).toBe(false);
    expect(matchesSupervisionFilters(ackOnly, 'exclude', 'exclude')).toBe(false);
    expect(matchesSupervisionFilters(both, 'exclude', 'exclude')).toBe(false);
  });
});

describe('pool quorum', () => {
  const pool = (statuses: HealthStatus[], minHealthy: number) =>
    computeRedundancyGroupRollup(
      { id: POOL_ID, name: 'Pool', minHealthy, color: '#3b82f6' },
      statuses.map((status, index) => makeComp({ id: String(index), status })),
    );

  it.each<[HealthStatus[], number, HealthStatus, boolean]>([
    [['OK', 'OK'], 1, 'OK', false],
    [['OK', 'WARNING'], 1, 'WARNING', true],
    [['OK', 'UNKNOWN'], 1, 'WARNING', true],
    [['WARNING', 'WARNING'], 1, 'WARNING', true],
    [['UNKNOWN', 'UNKNOWN'], 1, 'UNKNOWN', false],
    [['WARNING', 'CRITICAL'], 1, 'CRITICAL', false],
    // Unmonitored members neither help nor harm the pool
    [['OK', 'UNMONITORED'], 2, 'OK', false],
    [['UNMONITORED', 'UNMONITORED'], 1, 'UNMONITORED', false],
    [[], 1, 'UNMONITORED', false],
  ])('%j with %i required is %s', (statuses, minHealthy, status, degraded) => {
    expect(pool(statuses, minHealthy)).toMatchObject({ status, degraded });
  });

  it('counts only the members that affect health', () => {
    const group = { id: POOL_ID, name: 'Pool', minHealthy: 1, color: '#3b82f6' };
    const result = computeRedundancyGroupRollup(group, [
      makeComp({ id: '1' }),
      makeComp({ id: '2', status: 'WARNING', acknowledged: true }),
      makeComp({ id: '3', status: 'UNKNOWN', inDowntime: true }),
      makeComp({ id: '4', status: 'CRITICAL', impact: 'informational' }),
      makeComp({ id: '5', status: 'CRITICAL', isDataInterface: true }),
    ]);
    expect(result).toMatchObject({
      totalCriticalMembers: 3,
      healthyCount: 1,
      degradedCount: 2,
      downCount: 0,
      inDowntime: true,
      acknowledged: true,
    });
  });

  it('keeps the worst status reported for a shared host, in any order', () => {
    const group = { id: POOL_ID, name: 'Pool', minHealthy: 1, color: '#3b82f6' };
    const down = makeComp({ id: '1', status: 'CRITICAL', sharedHostId: 7 });
    const up = makeComp({ id: '2', sharedHostId: 7 });
    for (const members of [
      [down, up],
      [up, down],
    ]) {
      expect(computeRedundancyGroupRollup(group, members)).toMatchObject({
        status: 'CRITICAL',
        healthyCount: 0,
        downCount: 1,
      });
    }
  });
});

describe('environment roll-up', () => {
  it('counts each status, and ignores empty pools and unknown pool references', () => {
    const statuses: HealthStatus[] = ['OK', 'WARNING', 'CRITICAL', 'UNKNOWN', 'UNMONITORED'];
    const result = computeHealthRollup(
      statuses.map((status) => makeComp({ id: status, status, redundancyGroupId: 'gone' })),
      [{ id: POOL_ID, name: 'Empty', minHealthy: 1, color: '#3b82f6' }],
    );
    expect(result).toMatchObject({ status: 'CRITICAL', degraded: false, groups: [] });
    expect(result.counts).toEqual({
      total: 5,
      ok: 1,
      warning: 1,
      critical: 1,
      unknown: 1,
      unmonitored: 1,
      inDowntime: 0,
      acknowledged: 0,
      informational: 0,
    });
  });

  it('reports downtime and acknowledgement of critical components only', () => {
    const flags = { inDowntime: true, acknowledged: true };
    const informational = makeComp({ id: 'i', impact: 'informational', ...flags });
    expect(computeHealthRollup([makeComp({}), informational])).toMatchObject({
      inDowntime: false,
      acknowledged: false,
      counts: { inDowntime: 1, acknowledged: 1 },
    });
    expect(computeHealthRollup([makeComp({}), makeComp({ id: 'c', ...flags })])).toMatchObject({
      inDowntime: true,
      acknowledged: true,
    });
  });

  it('evaluates a shared component in every HA pool it belongs to while counting it once', () => {
    const POOL_2 = '00000000-0000-4000-8000-000000000002';
    const shared = makeComp({
      id: 'shared',
      status: 'CRITICAL',
      redundancyGroupId: POOL_ID,
      redundancyGroupIds: [POOL_ID, POOL_2],
    });
    const ok1 = makeComp({ id: 'ok1', status: 'OK', redundancyGroupId: POOL_ID });
    const ok2 = makeComp({ id: 'ok2', status: 'OK', redundancyGroupId: POOL_2 });
    const result = computeHealthRollup(
      [shared, ok1, ok2],
      [
        { id: POOL_ID, name: 'Pool 1', minHealthy: 1, color: '#0ea5e9' },
        { id: POOL_2, name: 'Pool 2', minHealthy: 1, color: '#6366f1' },
      ],
    );
    expect(result.counts.total).toBe(3);
    expect(result.counts.critical).toBe(1);
    expect(result.status).toBe('WARNING');
    expect(result.degraded).toBe(true);
    expect(result.groups).toHaveLength(2);
    for (const gr of result.groups) {
      expect(gr).toMatchObject({
        status: 'WARNING',
        degraded: true,
        totalCriticalMembers: 2,
        healthyCount: 1,
        downCount: 1,
      });
    }
  });

  it('scopes a multi-pool server by selected serviceChecks without altering its global status', () => {
    const POOL_B = '00000000-0000-4000-8000-000000000002';
    const srv1 = makeComp({
      id: 'srv-1',
      status: 'CRITICAL',
      redundancyGroupId: POOL_ID,
      redundancyGroupIds: [POOL_ID, POOL_B],
      services: [
        { hostId: 1, serviceId: 10, status: 'OK', inDowntime: false, acknowledged: false },
        { hostId: 1, serviceId: 20, status: 'CRITICAL', inDowntime: false, acknowledged: false },
      ],
    });
    const srv2 = makeComp({
      id: 'srv-2',
      status: 'OK',
      redundancyGroupId: POOL_ID,
      redundancyGroupIds: [POOL_ID, POOL_B],
      services: [
        { hostId: 2, serviceId: 10, status: 'OK', inDowntime: false, acknowledged: false },
        { hostId: 2, serviceId: 20, status: 'OK', inDowntime: false, acknowledged: false },
      ],
    });
    const srv3Ignored = makeComp({
      id: 'srv-3',
      status: 'CRITICAL',
      redundancyGroupId: POOL_ID,
      redundancyGroupIds: [POOL_ID],
      services: [],
    });

    const result = computeHealthRollup(
      [srv1, srv2, srv3Ignored],
      [
        {
          id: POOL_ID,
          name: 'Pool A',
          minHealthy: 1,
          color: '#0ea5e9',
          serviceChecks: [
            { nodeKey: 'srv-1', hostId: 1, serviceId: 10, serviceName: 'HTTP-A' },
            { nodeKey: 'srv-2', hostId: 2, serviceId: 10, serviceName: 'HTTP-A' },
          ],
        },
        {
          id: POOL_B,
          name: 'Pool B',
          minHealthy: 1,
          color: '#6366f1',
          serviceChecks: [
            { nodeKey: 'srv-1', hostId: 1, serviceId: 20, serviceName: 'HTTP-B' },
            { nodeKey: 'srv-2', hostId: 2, serviceId: 20, serviceName: 'HTTP-B' },
          ],
        },
      ],
    );

    expect(result.groups[0]).toMatchObject({
      id: POOL_ID,
      status: 'OK',
      degraded: false,
      totalCriticalMembers: 2,
      healthyCount: 2,
      downCount: 0,
    });
    expect(result.groups[1]).toMatchObject({
      id: POOL_B,
      status: 'WARNING',
      degraded: true,
      totalCriticalMembers: 2,
      healthyCount: 1,
      downCount: 1,
    });
  });

  it('uses worst status per member, flags missing checks UNKNOWN, respects quorum and downtime suppression', () => {
    const group = {
      id: POOL_ID,
      name: 'Scoped',
      minHealthy: 2,
      color: '#0ea5e9',
      serviceChecks: [
        { nodeKey: 'srv-1', hostId: 1, serviceId: 1, serviceName: 'HTTP' },
        { nodeKey: 'srv-1', hostId: 1, serviceId: 2, serviceName: 'TLS' },
        { nodeKey: 'srv-2', hostId: 2, serviceId: 1, serviceName: 'HTTP' },
      ],
    };

    const srv1 = makeComp({
      id: 'srv-1',
      status: 'CRITICAL', // host down, unchecked CRITICAL ignored
      services: [
        { hostId: 1, serviceId: 1, status: 'OK', inDowntime: false, acknowledged: false },
        { hostId: 1, serviceId: 2, status: 'CRITICAL', inDowntime: true, acknowledged: true },
        { hostId: 1, serviceId: 99, status: 'CRITICAL', inDowntime: false, acknowledged: false },
      ],
    });
    const srv2 = makeComp({
      id: 'srv-2',
      status: 'OK',
      services: [{ hostId: 2, serviceId: 1, status: 'OK', inDowntime: false, acknowledged: false }],
    });

    // Without downtime suppression: srv-1 is CRITICAL -> quorum 1 < minHealthy 2 -> CRITICAL
    expect(computeRedundancyGroupRollup(group, [srv1, srv2])).toMatchObject({
      status: 'CRITICAL',
      healthyCount: 1,
      downCount: 1,
      totalCriticalMembers: 2,
      inDowntime: true,
      acknowledged: true,
    });

    // With downtime suppression: srv-1's downtime CRITICAL check becomes OK -> both OK
    expect(
      computeRedundancyGroupRollup(group, [srv1, srv2], { downtimeSuppressesCritical: true }),
    ).toMatchObject({
      status: 'OK',
      healthyCount: 2,
      downCount: 0,
    });

    // Missing check evaluates as UNKNOWN
    const srv2Missing = makeComp({ id: 'srv-2', status: 'OK', services: [] });
    expect(
      computeRedundancyGroupRollup(group, [srv1, srv2Missing], {
        downtimeSuppressesCritical: true,
      }),
    ).toMatchObject({
      status: 'UNKNOWN',
      healthyCount: 1,
      degradedCount: 1,
    });
  });

  it('does not suppress non-downtime critical check when another check is in downtime', () => {
    const group = {
      id: POOL_ID,
      name: 'Mixed',
      minHealthy: 1,
      color: '#0ea5e9',
      serviceChecks: [
        { nodeKey: 'srv-1', hostId: 1, serviceId: 1, serviceName: 'HTTP' },
        { nodeKey: 'srv-1', hostId: 1, serviceId: 2, serviceName: 'TLS' },
      ],
    };
    const srv1 = makeComp({
      id: 'srv-1',
      status: 'CRITICAL',
      services: [
        { hostId: 1, serviceId: 1, status: 'CRITICAL', inDowntime: true, acknowledged: false },
        { hostId: 1, serviceId: 2, status: 'CRITICAL', inDowntime: false, acknowledged: false },
      ],
    });
    expect(
      computeRedundancyGroupRollup(group, [srv1], { downtimeSuppressesCritical: true }),
    ).toMatchObject({ status: 'CRITICAL', downCount: 1, healthyCount: 0 });
  });
});
