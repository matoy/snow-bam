import {
  worstStatus,
  type CentreonBinding,
  type CentreonConfig,
  type CentreonServiceCheck,
  type ComponentHealth,
  type HealthStatus,
} from '@snow-bam/shared';
import type { centreonStatusCache } from '../../db/schema.js';
import { buildCentreonDeepLink } from '../../connectors/centreon/live.js';

export type CacheRow = typeof centreonStatusCache.$inferSelect;

export interface CentreonCacheIndex {
  byHostId: Map<number, CacheRow>;
  byToken: Map<string, CacheRow>;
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

  for (const host of cacheRows) {
    byHostId.set(host.hostId, host);
    if (!cfg.enabled) continue;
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

  return { byHostId, byToken };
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
  node: { name: string; fqdn: string | null; ipAddress: string | null },
  binding: CentreonBinding,
  cacheIndex: CentreonCacheIndex,
  centreonCfg: CentreonConfig,
  includeDeepLinks = true,
): ComponentHealth {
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

  let matched: CacheRow | null = null;
  let matchedBy: ComponentHealth['matchedBy'];

  if ((binding.mode === 'host' || binding.mode === 'services') && binding.hostId) {
    matched = cacheIndex.byHostId.get(binding.hostId) ?? null;
    matchedBy = binding.mode === 'services' ? 'manual_services' : 'manual_host';
  } else {
    matched = autoMatchHostIndexed(node, cacheIndex, centreonCfg.autoMatch);
    matchedBy = matched ? 'auto_match' : 'none';
  }

  if (!matched) {
    return {
      status: 'UNMONITORED',
      hostId: binding.hostId,
      hostName: binding.hostName,
      hostStatus: null,
      output: null,
      inDowntime: false,
      acknowledged: false,
      matchedBy,
      services: [],
      lastSyncedAt: null,
      deepLink: null,
    };
  }

  const allServices = (matched.servicesJson as CentreonServiceCheck[]) ?? [];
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

  const servicesWithFreshLinks =
    includeDeepLinks && centreonCfg.baseUrl.trim()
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
    services: servicesWithFreshLinks,
    lastSyncedAt: matched.lastSyncedAt.toISOString(),
    deepLink: dynamicHostDeepLink ?? matched.deepLink,
  };
}
