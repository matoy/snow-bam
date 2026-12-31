import {
  LB_REFERENCE_CLASS_FIELD,
  LB_SERVICE_CLASS,
  extractSnowFieldDisplay,
  worstStatus,
  type CentreonBinding,
  type CentreonCheckTarget,
  type CentreonConfig,
  type CentreonServiceCheck,
  type ComponentHealth,
  type DiagramMonitoringRules,
  type HealthStatus,
} from '@snow-bam/shared';
import type { centreonStatusCache } from '../../db/schema.js';
import { buildCentreonDeepLink } from '../../connectors/centreon/live.js';

export type CacheRow = typeof centreonStatusCache.$inferSelect;
type CachedCheck = { host: CacheRow; check: CentreonServiceCheck };

export interface CentreonCacheIndex {
  byHostId: Map<number, CacheRow>;
  byToken: Map<string, CacheRow>;
  byExactHostName: Map<string, CacheRow[]>;
  checksByProfile: Map<string, Map<string, CachedCheck[]>>;
}

function append<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const previous = map.get(key);
  if (previous) previous.push(value);
  else map.set(key, [value]);
}

function normalizeMatchToken(value: string, cfg: CentreonConfig['autoMatch']): string {
  let out = value.trim();
  if (cfg.stripFqdnDomain && out.includes('.') && !/^\d{1,3}(\.\d{1,3}){3}$/.test(out)) {
    out = out.split('.')[0] ?? out;
  }
  if (cfg.caseInsensitive) out = out.toLowerCase();
  return out;
}

/**
 * Builds an O(1) lookup index over cached Centreon hosts keyed by normalized target fields
 * while preserving first-match priority order.
 */
export function buildCentreonCacheIndex(
  cacheRows: CacheRow[],
  cfg: CentreonConfig['autoMatch'],
): CentreonCacheIndex {
  const byHostId = new Map<number, CacheRow>();
  const byToken = new Map<string, CacheRow>();
  const byExactHostName = new Map<string, CacheRow[]>();

  for (const host of cacheRows) {
    byHostId.set(host.hostId, host);
    if (!cfg.enabled) continue;
    append(byExactHostName, host.hostName, host);
    for (const field of cfg.targetFields) {
      let raw: string | null = null;
      if (field === 'name') raw = host.hostName;
      else if (field === 'alias') raw = host.hostAlias;
      else if (field === 'address') raw = host.hostAddress;
      if (!raw) continue;
      const token = normalizeMatchToken(raw, cfg);
      if (token && !byToken.has(token)) {
        byToken.set(token, host);
      }
    }
  }

  return { byHostId, byToken, byExactHostName, checksByProfile: new Map() };
}

function checksByName(index: CentreonCacheIndex, rule: DiagramMonitoringRules['network']) {
  const key = JSON.stringify([rule.checkPrefix, rule.separator]);
  const existing = index.checksByProfile.get(key);
  if (existing) return existing;
  const byName = new Map<string, CachedCheck[]>();
  for (const host of index.byHostId.values()) {
    for (const check of cachedServices(host)) {
      if (!check.name.startsWith(rule.checkPrefix + rule.separator)) continue;
      const name = check.name.slice(check.name.lastIndexOf(rule.separator) + rule.separator.length);
      if (name) append(byName, name, { host, check });
    }
  }
  index.checksByProfile.set(key, byName);
  return byName;
}

function cachedServices(host: CacheRow): CentreonServiceCheck[] {
  return (host.servicesJson as CentreonServiceCheck[]) ?? [];
}

function resolveChecks(targets: CentreonCheckTarget[], index: CentreonCacheIndex): CachedCheck[] {
  return targets.flatMap(({ hostId, serviceId }) => {
    const host = index.byHostId.get(hostId);
    if (!host) return [];
    const check = cachedServices(host).find((service) => service.serviceId === serviceId);
    return check ? [{ host, check }] : [];
  });
}

function aggregateChecks(
  checks: CachedCheck[],
  expectedCount: number,
  matchedBy: ComponentHealth['matchedBy'],
  cfg: CentreonConfig,
  includeDeepLinks: boolean,
  includeServiceDeepLinks = true,
): ComponentHealth {
  const unique = [
    ...new Map(
      checks.map((pair) => [`${pair.host.hostId}:${pair.check.serviceId}`, pair]),
    ).values(),
  ];
  const cutoff = Date.now() - 2 * cfg.pollingIntervalSeconds * 1000;
  const fresh = unique.filter(({ host }) => host.lastSyncedAt.getTime() >= cutoff);
  const active = fresh.filter(({ check }) => !check.inDowntime);
  const allInDowntime = expectedCount > 0 && fresh.length === expectedCount && active.length === 0;
  const evaluated = allInDowntime ? fresh : active;
  const usable = evaluated.filter(({ check }) =>
    ['OK', 'WARNING', 'CRITICAL'].includes(check.status),
  );
  const status =
    unique.length === 0
      ? expectedCount === 0
        ? 'UNMONITORED'
        : 'UNKNOWN'
      : usable.length === 0
        ? 'UNKNOWN'
        : usable.every(({ check }) => check.status === 'CRITICAL')
          ? 'CRITICAL'
          : usable.filter(({ check }) => check.status === 'OK').length === expectedCount
            ? 'OK'
            : 'WARNING';
  return {
    status,
    degraded: status === 'WARNING',
    hostId: null,
    hostName: null,
    hostStatus: null,
    output: null,
    inDowntime: allInDowntime,
    acknowledged:
      usable.some(({ check }) => check.status === 'CRITICAL' || check.status === 'WARNING') &&
      usable.every(({ check }) => check.status === 'OK' || check.acknowledged),
    matchedBy,
    services: unique.map(({ host, check }) => ({
      ...check,
      hostId: host.hostId,
      hostName: host.hostName,
      status: host.lastSyncedAt.getTime() >= cutoff ? check.status : 'UNKNOWN',
      deepLink: !includeServiceDeepLinks
        ? null
        : includeDeepLinks && cfg.baseUrl.trim()
          ? (buildCentreonDeepLink(cfg, {
              hostId: host.hostId,
              hostName: host.hostName,
              serviceId: check.serviceId,
              serviceName: check.name,
            }) ?? check.deepLink)
          : check.deepLink,
    })),
    lastSyncedAt: fresh.reduce<string | null>((latest, { host }) => {
      const timestamp = host.lastSyncedAt.toISOString();
      return !latest || timestamp > latest ? timestamp : latest;
    }, null),
    deepLink: null,
  };
}

export function autoMatchHostIndexed(
  item: { name: string; fqdn: string | null; ipAddress: string | null },
  index: CentreonCacheIndex,
  cfg: CentreonConfig['autoMatch'],
): CacheRow | null {
  if (!cfg.enabled) return null;

  for (const field of cfg.sourceFields) {
    let raw: string | null = null;
    if (field === 'name') raw = item.name;
    else if (field === 'fqdn') raw = item.fqdn;
    else if (field === 'ip_address') raw = item.ipAddress;
    if (!raw) continue;
    const token = normalizeMatchToken(raw, cfg);
    if (!token) continue;
    const found = index.byToken.get(token);
    if (found) return found;
  }
  return null;
}

export function autoMatchHost(
  item: { name: string; fqdn: string | null; ipAddress: string | null },
  cacheRows: CacheRow[],
  cfg: CentreonConfig['autoMatch'],
): CacheRow | null {
  if (!cfg.enabled) return null;
  return autoMatchHostIndexed(item, buildCentreonCacheIndex(cacheRows, cfg), cfg);
}

export function buildComponentHealth(
  node: {
    name: string;
    fqdn: string | null;
    ipAddress: string | null;
    sysClassName?: string | null;
    attributes?: Record<string, unknown> | null;
  },
  binding: CentreonBinding,
  cacheIndex: CentreonCacheIndex,
  centreonCfg: CentreonConfig,
  includeDeepLinks = true,
  rules = centreonCfg.diagramMonitoring,
): ComponentHealth {
  const includeServiceDeepLinks = node.sysClassName === LB_SERVICE_CLASS;
  if (binding.mode === 'none') {
    return {
      status: 'UNMONITORED',
      hostId: null,
      hostName: null,
      hostStatus: null,
      output: null,
      inDowntime: false,
      acknowledged: false,
      matchedBy: 'none',
      services: [],
      lastSyncedAt: null,
      deepLink: null,
    };
  }

  if (binding.mode === 'services' && binding.checkTargets?.length) {
    return aggregateChecks(
      resolveChecks(binding.checkTargets, cacheIndex),
      binding.checkTargets.length,
      'manual_services',
      centreonCfg,
      includeDeepLinks,
      includeServiceDeepLinks,
    );
  }
  let matched: CacheRow | null = null;
  let matchedBy: ComponentHealth['matchedBy'];
  let lbMatch: ComponentHealth['lbMatch'];

  if ((binding.mode === 'host' || binding.mode === 'services') && binding.hostId) {
    matched = cacheIndex.byHostId.get(binding.hostId) ?? null;
    matchedBy = binding.mode === 'services' ? 'manual_services' : 'manual_host';
  } else if (binding.mode === 'auto' && node.sysClassName === LB_SERVICE_CLASS) {
    const ownerClass = extractSnowFieldDisplay(node.attributes?.[LB_REFERENCE_CLASS_FIELD]);
    const candidates = (['network', 'cloud'] as const).filter(
      (profile) => ownerClass?.toLowerCase() === rules[profile].ownerClass.toLowerCase(),
    );
    const [profile] = candidates;
    lbMatch = { ownerClass: ownerClass ?? undefined, profile };
    matchedBy = 'none';
    if (!ownerClass) lbMatch.issue = 'missing_reference';
    else if (!profile) lbMatch.issue = 'unsupported_class';
    else if (candidates.length > 1) lbMatch.issue = 'ambiguous';
    else if (!centreonCfg.autoMatch.enabled || !rules[profile].enabled) lbMatch.issue = 'disabled';
    else if (profile === 'network') {
      const rule = rules.network;
      const target = node.name.trim();
      const matches = (checksByName(cacheIndex, rule).get(target) ?? []).filter(({ check }) =>
        check.name.slice(rule.checkPrefix.length).startsWith(rule.pathPrefix),
      );
      const paths = [...new Set(matches.map(({ check }) => check.name))].sort();
      lbMatch.target = paths[0] ?? target;
      if (paths.length > 1) {
        return {
          ...aggregateChecks([], 0, 'none', centreonCfg, includeDeepLinks),
          status: 'UNKNOWN',
          lbMatch: { ...lbMatch, issue: 'ambiguous', target },
          ambiguousServicePaths: paths,
        };
      }
      if (matches.length === 0) lbMatch.issue = 'no_match';
      else
        return {
          ...aggregateChecks(
            matches,
            matches.length,
            'auto_lb_services',
            centreonCfg,
            includeDeepLinks,
          ),
          lbMatch,
        };
    } else {
      const name = node.name.trim();
      const separator = rules.cloud.separator;
      const delimiter = name.indexOf(separator);
      const target = delimiter > 0 ? name.slice(0, delimiter).trim() : '';
      if (!target || !name.slice(delimiter + separator.length).trim())
        lbMatch.issue = 'invalid_name';
      else {
        lbMatch.target = target;
        const hosts = cacheIndex.byExactHostName.get(target) ?? [];
        if (hosts.length === 1 && hosts[0]) {
          matched = hosts[0];
          matchedBy = 'auto_shared_host';
        } else lbMatch.issue = hosts.length > 1 ? 'ambiguous' : 'no_match';
      }
    }
  } else {
    matched = autoMatchHostIndexed(node, cacheIndex, centreonCfg.autoMatch);
    matchedBy = matched ? 'auto_match' : 'none';
  }

  if (!matched) {
    return {
      status: lbMatch?.issue === 'ambiguous' ? 'UNKNOWN' : 'UNMONITORED',
      hostId: binding.hostId,
      hostName: binding.hostName,
      hostStatus: null,
      output: null,
      inDowntime: false,
      acknowledged: false,
      matchedBy,
      lbMatch,
      services: [],
      lastSyncedAt: null,
      deepLink: null,
    };
  }

  const allServices = cachedServices(matched);
  const selectedServices =
    binding.mode === 'services' && binding.serviceIds.length > 0
      ? allServices.filter((s) => binding.serviceIds.includes(s.serviceId))
      : allServices;

  const statuses: HealthStatus[] = [];
  if (binding.mode !== 'services') statuses.push(matched.hostStatus as HealthStatus);
  for (const s of selectedServices) statuses.push(s.status);

  const status = worstStatus(statuses);
  const inDowntime =
    (binding.mode !== 'services' && matched.inDowntime) ||
    selectedServices.some((s) => s.inDowntime);
  const acknowledged =
    (binding.mode !== 'services' && matched.acknowledged) ||
    selectedServices.some((s) => s.acknowledged);

  const dynamicHostDeepLink =
    includeDeepLinks && centreonCfg.baseUrl.trim()
      ? buildCentreonDeepLink(centreonCfg, { hostName: matched.hostName, hostId: matched.hostId })
      : null;

  // Per-service links are only rendered for LB services; omitting them elsewhere keeps
  // diagram payloads small (each Centreon link is ~800 bytes).
  const servicesWithFreshLinks = !includeServiceDeepLinks
    ? selectedServices.map((s) => ({ ...s, deepLink: null }))
    : includeDeepLinks && centreonCfg.baseUrl.trim()
      ? selectedServices.map((s) => ({
          ...s,
          deepLink:
            buildCentreonDeepLink(centreonCfg, {
              hostName: matched.hostName,
              hostId: matched.hostId,
              serviceId: s.serviceId,
              serviceName: s.name,
            }) ?? s.deepLink,
        }))
      : selectedServices;

  return {
    status,
    hostId: matched.hostId,
    hostName: matched.hostName,
    hostStatus: matched.hostStatus as HealthStatus,
    output: matched.output,
    inDowntime,
    acknowledged,
    matchedBy,
    lbMatch,
    services: servicesWithFreshLinks,
    lastSyncedAt: matched.lastSyncedAt.toISOString(),
    deepLink: dynamicHostDeepLink ?? matched.deepLink,
  };
}
