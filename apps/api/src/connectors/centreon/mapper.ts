import {
  normalizeCentreonHostStatus,
  normalizeCentreonServiceStatus,
  type CentreonConfig,
  type CentreonServiceCheck,
} from '@snow-bam/shared';
import type { CentreonHostSnapshot } from './types.js';
import { buildCentreonDeepLink } from './urls.js';

export interface CentreonResourceDto {
  id: number;
  type: 'host' | 'service' | 'metaservice';
  name: string;
  alias?: string;
  fqdn?: string;
  information?: string;
  status?: { code?: number; name?: string };
  is_in_downtime?: boolean;
  is_acknowledged?: boolean;
  in_downtime?: boolean;
  acknowledged?: boolean;
  last_check?: string;
  parent?: {
    id: number;
    name?: string;
    alias?: string;
    fqdn?: string;
    status?: { code?: number; name?: string };
  };
}

/**
 * Filters a Centreon `/monitoring/resources` response down to the exact requested host IDs
 * and their child services, dropping stray services whose own service ID collides with a host ID.
 */
export function filterResourcesByHostIds(
  resources: CentreonResourceDto[],
  hostIds: Set<number>,
): CentreonResourceDto[] {
  return resources.filter(
    (r) =>
      (r.type === 'host' && hostIds.has(r.id)) ||
      (r.type === 'service' && r.parent?.id != null && hostIds.has(r.parent.id)),
  );
}

/**
 * Maps Centreon `/monitoring/resources` DTOs into host snapshots with deduplicated services
 * and backfilled host metadata when a service row arrives before its parent host row.
 */
export function mapCentreonResourcesToSnapshots(
  resources: CentreonResourceDto[],
  config: Pick<CentreonConfig, 'baseUrl' | 'apiVersion' | 'deepLinkTemplate'>,
): CentreonHostSnapshot[] {
  const hostMap = new Map<number, CentreonHostSnapshot>();
  const servicesByHost = new Map<number, Map<number, CentreonServiceCheck>>();

  for (const r of resources) {
    if (r.type === 'host') {
      const existing = hostMap.get(r.id);
      const snap: CentreonHostSnapshot = existing ?? {
        hostId: r.id,
        hostName: r.name,
        hostAlias: r.alias ?? null,
        hostAddress: r.fqdn ?? null,
        hostStatus: normalizeCentreonHostStatus(r.status?.name ?? r.status?.code ?? -1),
        inDowntime: Boolean(r.is_in_downtime ?? r.in_downtime),
        acknowledged: Boolean(r.is_acknowledged ?? r.acknowledged),
        output: r.information ?? '',
        services: [],
        deepLink: buildCentreonDeepLink(config, { hostName: r.name, hostId: r.id }),
      };
      if (r.name) snap.hostName = r.name;
      if (r.alias != null) snap.hostAlias = r.alias;
      if (r.fqdn != null) snap.hostAddress = r.fqdn;
      snap.hostStatus = normalizeCentreonHostStatus(r.status?.name ?? r.status?.code ?? -1);
      snap.inDowntime = Boolean(r.is_in_downtime ?? r.in_downtime);
      snap.acknowledged = Boolean(r.is_acknowledged ?? r.acknowledged);
      snap.output = r.information ?? snap.output;
      snap.deepLink = buildCentreonDeepLink(config, { hostName: snap.hostName, hostId: r.id });
      hostMap.set(r.id, snap);
    } else if (r.type === 'service' && r.parent?.id) {
      const parentId = r.parent.id;
      const parentName = r.parent.name ?? String(parentId);
      let host = hostMap.get(parentId);
      if (!host) {
        host = {
          hostId: parentId,
          hostName: parentName,
          hostAlias: r.parent.alias ?? null,
          hostAddress: r.parent.fqdn ?? null,
          hostStatus: normalizeCentreonHostStatus(
            r.parent.status?.name ?? r.parent.status?.code ?? -1,
          ),
          inDowntime: false,
          acknowledged: false,
          output: '',
          services: [],
          deepLink: buildCentreonDeepLink(config, {
            hostName: parentName,
            hostId: parentId,
          }),
        };
        hostMap.set(parentId, host);
      }
      const serviceCheck: CentreonServiceCheck = {
        serviceId: r.id,
        hostId: parentId,
        hostName: host.hostName,
        name: r.name,
        status: normalizeCentreonServiceStatus(r.status?.name ?? r.status?.code ?? -1),
        output: r.information ?? '',
        inDowntime: Boolean(r.is_in_downtime ?? r.in_downtime),
        acknowledged: Boolean(r.is_acknowledged ?? r.acknowledged),
        lastCheck: r.last_check ?? null,
        deepLink: buildCentreonDeepLink(config, {
          hostName: host.hostName,
          hostId: parentId,
          serviceId: r.id,
          serviceName: r.name,
        }),
      };
      let hostServices = servicesByHost.get(parentId);
      if (!hostServices) {
        hostServices = new Map<number, CentreonServiceCheck>();
        servicesByHost.set(parentId, hostServices);
      }
      hostServices.set(r.id, serviceCheck);
    }
  }

  for (const [hostId, host] of hostMap) {
    const svcMap = servicesByHost.get(hostId);
    if (svcMap) {
      host.services = Array.from(svcMap.values());
    }
  }

  return Array.from(hostMap.values());
}
