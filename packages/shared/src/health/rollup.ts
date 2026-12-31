import type {
  HealthStatus,
  RedundancyGroup,
  RedundancyGroupRollup,
  RollupComponentInput,
  RollupOptions,
  RollupResult,
} from '../types/health.js';

const SEVERITY_RANK: Record<HealthStatus, number> = {
  UNMONITORED: 0,
  OK: 1,
  UNKNOWN: 2,
  WARNING: 3,
  CRITICAL: 4,
};

export function worstStatus(statuses: HealthStatus[]): HealthStatus {
  if (statuses.length === 0) return 'UNMONITORED';
  let best: HealthStatus = 'UNMONITORED';
  for (const s of statuses) {
    if (SEVERITY_RANK[s] > SEVERITY_RANK[best]) {
      best = s;
    }
  }
  return best;
}

export function normalizeCentreonHostStatus(code: number | string): HealthStatus {
  const value = typeof code === 'string' ? code.toUpperCase() : String(code);
  switch (value) {
    case '0':
    case 'UP':
    case 'OK':
      return 'OK';
    case '1':
    case 'DOWN':
    case 'CRITICAL':
      return 'CRITICAL';
    case '2':
    case 'UNREACHABLE':
    case 'UNKNOWN':
      return 'UNKNOWN';
    case '4':
    case 'PENDING':
      return 'UNKNOWN';
    default:
      return 'UNMONITORED';
  }
}

export function normalizeCentreonServiceStatus(code: number | string): HealthStatus {
  const value = typeof code === 'string' ? code.toUpperCase() : String(code);
  switch (value) {
    case '0':
    case 'OK':
      return 'OK';
    case '1':
    case 'WARNING':
      return 'WARNING';
    case '2':
    case 'CRITICAL':
      return 'CRITICAL';
    case '3':
    case 'UNKNOWN':
    case '4':
    case 'PENDING':
      return 'UNKNOWN';
    default:
      return 'UNMONITORED';
  }
}

function effectiveMemberStatus(
  component: RollupComponentInput,
  options: RollupOptions,
): HealthStatus {
  if (options.downtimeSuppressesCritical && component.inDowntime && component.status !== 'OK') {
    return 'OK';
  }
  return component.status;
}

/**
 * Computes health roll-up for a redundancy / HA pool (e.g. multiple web frontends behind a Load Balancer).
 * - All critical members OK -> OK
 * - At least `minHealthy` members OK AND at least one member degraded/down/unknown -> WARNING (degraded mode!)
 * - Fewer than `minHealthy` members OK (and at least one monitored down/degraded) -> CRITICAL
 * - All members UNMONITORED -> UNMONITORED
 */
export function computeRedundancyGroupRollup(
  group: RedundancyGroup,
  members: RollupComponentInput[],
  options: RollupOptions = {},
): RedundancyGroupRollup {
  const allCriticalMembers = members.filter((m) => m.impact === 'critical' && !m.isDataInterface);
  const configuredChecks = group.serviceChecks ?? [];
  const hasScopedChecks = configuredChecks.length > 0;

  let criticalMembers = allCriticalMembers;
  const effectiveStatuses: HealthStatus[] = [];
  let collapsedSharedMembers = false;
  let inDowntime = false;
  let acknowledged = false;

  if (hasScopedChecks) {
    const checksByNodeKey = new Map<string, typeof configuredChecks>();
    for (const check of configuredChecks) {
      const bucket = checksByNodeKey.get(check.nodeKey);
      if (bucket) bucket.push(check);
      else checksByNodeKey.set(check.nodeKey, [check]);
    }
    criticalMembers = allCriticalMembers.filter((m) => checksByNodeKey.has(m.id));
    for (const member of criticalMembers) {
      const targets = checksByNodeKey.get(member.id) ?? [];
      const serviceByKey = new Map(
        (member.services ?? []).map((s) => [`${s.hostId}:${s.serviceId}`, s]),
      );
      const memberCheckStatuses: HealthStatus[] = [];
      for (const target of targets) {
        const svc = serviceByKey.get(`${target.hostId}:${target.serviceId}`);
        if (!svc) {
          memberCheckStatuses.push('UNKNOWN');
          continue;
        }
        if (svc.inDowntime) inDowntime = true;
        if (svc.acknowledged) acknowledged = true;
        memberCheckStatuses.push(
          options.downtimeSuppressesCritical && svc.inDowntime && svc.status !== 'OK'
            ? 'OK'
            : svc.status,
        );
      }
      effectiveStatuses.push(worstStatus(memberCheckStatuses));
    }
  } else {
    const sharedStatuses = new Map<number, HealthStatus>();
    for (const member of criticalMembers) {
      const status = effectiveMemberStatus(member, options);
      if (member.sharedHostId === undefined) effectiveStatuses.push(status);
      else {
        const previous = sharedStatuses.get(member.sharedHostId);
        sharedStatuses.set(
          member.sharedHostId,
          previous === undefined ? status : worstStatus([previous, status]),
        );
      }
    }
    effectiveStatuses.push(...sharedStatuses.values());
    collapsedSharedMembers = effectiveStatuses.length < criticalMembers.length;
    inDowntime = criticalMembers.some((m) => m.inDowntime);
    acknowledged = criticalMembers.some((m) => m.acknowledged);
  }
  const monitoredMembers = effectiveStatuses.filter((s) => s !== 'UNMONITORED');

  const healthyCount = effectiveStatuses.filter((s) => s === 'OK').length;
  const downCount = effectiveStatuses.filter((s) => s === 'CRITICAL').length;
  const degradedCount = effectiveStatuses.filter((s) => s === 'WARNING' || s === 'UNKNOWN').length;

  let status: HealthStatus;
  let degraded = false;

  if (monitoredMembers.length === 0) {
    status = 'UNMONITORED';
  } else if (
    collapsedSharedMembers &&
    healthyCount === monitoredMembers.length &&
    healthyCount < group.minHealthy
  ) {
    status = 'WARNING';
    degraded = true;
  } else if (healthyCount === monitoredMembers.length && downCount === 0 && degradedCount === 0) {
    status = 'OK';
  } else if (healthyCount >= group.minHealthy) {
    // Enough healthy nodes remain to serve traffic -> Degraded mode (WARNING), NOT CRITICAL outage!
    status = 'WARNING';
    degraded = true;
  } else {
    // Quorum lost -> CRITICAL outage (or worst non-OK status if nothing is CRITICAL yet)
    status = downCount > 0 ? 'CRITICAL' : worstStatus(monitoredMembers);
    degraded = status === 'WARNING';
  }

  return {
    id: group.id,
    name: group.name,
    minHealthy: group.minHealthy,
    status,
    totalCriticalMembers: criticalMembers.length,
    healthyCount,
    degradedCount,
    downCount,
    inDowntime,
    acknowledged,
    degraded,
  };
}

/**
 * Computes environment-level or application-level health roll-up.
 * Data Interfaces and informational components are explicitly excluded from status escalation.
 */
export function computeHealthRollup(
  components: RollupComponentInput[],
  groups: RedundancyGroup[] = [],
  options: RollupOptions = {},
): RollupResult {
  const counts: RollupResult['counts'] = {
    total: 0,
    ok: 0,
    warning: 0,
    critical: 0,
    unknown: 0,
    unmonitored: 0,
    inDowntime: 0,
    acknowledged: 0,
    informational: 0,
  };

  // Data interfaces are never part of health roll-up
  const eligible = components.filter((c) => !c.isDataInterface);
  counts.total = eligible.length;

  for (const c of eligible) {
    if (c.inDowntime) counts.inDowntime += 1;
    if (c.acknowledged) counts.acknowledged += 1;
    if (c.impact === 'informational') {
      counts.informational += 1;
      continue;
    }
    switch (c.status) {
      case 'OK':
        counts.ok += 1;
        break;
      case 'WARNING':
        counts.warning += 1;
        break;
      case 'CRITICAL':
        counts.critical += 1;
        break;
      case 'UNKNOWN':
        counts.unknown += 1;
        break;
      default:
        counts.unmonitored += 1;
        break;
    }
  }

  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const membersByGroup = new Map<string, RollupComponentInput[]>();
  const standaloneCritical: RollupComponentInput[] = [];

  for (const c of eligible) {
    if (c.impact !== 'critical') continue;
    const rawPoolIds =
      c.redundancyGroupIds !== undefined
        ? Array.from(new Set(c.redundancyGroupIds.filter(Boolean)))
        : c.redundancyGroupId
          ? [c.redundancyGroupId]
          : [];
    const matchedPoolIds = rawPoolIds.filter((id) => groupMap.has(id));
    if (matchedPoolIds.length > 0) {
      for (const poolId of matchedPoolIds) {
        const bucket = membersByGroup.get(poolId) ?? [];
        bucket.push(c);
        membersByGroup.set(poolId, bucket);
      }
    } else {
      standaloneCritical.push(c);
    }
  }

  const contributors: HealthStatus[] = [];
  const groupRollups: RedundancyGroupRollup[] = [];

  for (const group of groups) {
    const members = membersByGroup.get(group.id) ?? [];
    if (members.length === 0) continue;
    const gr = computeRedundancyGroupRollup(group, members, options);
    groupRollups.push(gr);
    contributors.push(gr.status);
  }

  for (const c of standaloneCritical) {
    contributors.push(effectiveMemberStatus(c, options));
  }

  const status = worstStatus(contributors);
  const inDowntime = eligible.some((c) => c.impact === 'critical' && c.inDowntime);
  const acknowledged = eligible.some((c) => c.impact === 'critical' && c.acknowledged);
  const degraded = status === 'WARNING' && groupRollups.some((g) => g.degraded);

  return {
    status,
    inDowntime,
    acknowledged,
    degraded,
    counts,
    groups: groupRollups,
  };
}

export function rollupApplicationHealth(environmentStatuses: HealthStatus[]): HealthStatus {
  return worstStatus(environmentStatuses);
}

export type TriStateFilterValue = 'all' | 'only' | 'exclude';

/**
 * Evaluates 3-state monitoring supervision filters (Downtime & ACK) on an application or environment.
 */
export function matchesSupervisionFilters(
  item: { inDowntime: boolean; acknowledged: boolean },
  downtime: TriStateFilterValue,
  ack: TriStateFilterValue,
): boolean {
  if (downtime === 'only' && !item.inDowntime) return false;
  if (downtime === 'exclude' && item.inDowntime) return false;
  if (ack === 'only' && !item.acknowledged) return false;
  if (ack === 'exclude' && item.acknowledged) return false;
  return true;
}
