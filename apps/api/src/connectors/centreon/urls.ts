import { LEGACY_CENTREON_DEEP_LINK_TEMPLATE, type CentreonConfig } from '@snow-bam/shared';
import { sanitizeExternalUrl, stripTrailingSlash } from '../../security/url.js';

export { LEGACY_CENTREON_DEEP_LINK_TEMPLATE };

/**
 * Builds the Centreon REST API v2 base URL with a configurable version segment
 * (e.g. `latest`, `v26.10`, `v27.04`, or `api/v26.10`).
 */
export function buildCentreonApiBase(baseUrl: string, apiVersion = 'latest'): string {
  const cleanedBase = stripTrailingSlash(baseUrl.trim());
  const cleanedVersion = apiVersion.trim().replace(/^\/+|\/+$/g, '') || 'latest';
  if (/\.\.|\s|[?#\\]/.test(cleanedVersion)) {
    throw new Error(`Invalid Centreon API version segment: "${apiVersion}"`);
  }
  const versionPath = cleanedVersion.startsWith('api/')
    ? `/${cleanedVersion}`
    : `/api/${cleanedVersion}`;
  if (cleanedBase.endsWith('/centreon')) {
    return `${cleanedBase}${versionPath}`;
  }
  return `${cleanedBase}/centreon${versionPath}`;
}

export interface CentreonDeepLinkTarget {
  hostName: string;
  hostId?: number | null;
  serviceId?: number | null;
  serviceName?: string | null;
}

/**
 * Builds a Centreon 26.10 Resources Status deep-link that explicitly overrides any
 * browser-cached filter using the full `{ id, name, criterias }` structure and, when IDs
 * are known, opens the right-hand host Services/Alerts (or service Details) drawer directly.
 */
export function buildCentreonDeepLink(
  config: Pick<CentreonConfig, 'baseUrl' | 'apiVersion' | 'deepLinkTemplate'>,
  target: CentreonDeepLinkTarget,
): string | null {
  const sanitized = sanitizeExternalUrl(config.baseUrl);
  if (!sanitized) return null;
  const cleanedBase = stripTrailingSlash(sanitized);
  const hasCentreonSuffix = cleanedBase.endsWith('/centreon');
  const originBase = hasCentreonSuffix ? cleanedBase.slice(0, -'/centreon'.length) : cleanedBase;
  const webBase = hasCentreonSuffix ? cleanedBase : `${cleanedBase}/centreon`;

  const rawTpl = (config.deepLinkTemplate ?? '').trim();
  if (rawTpl && rawTpl !== LEGACY_CENTREON_DEEP_LINK_TEMPLATE) {
    const baseReplacement = rawTpl.includes('{baseUrl}/centreon') ? originBase : webBase;
    return rawTpl
      .replaceAll('{baseUrl}', baseReplacement)
      .replaceAll('{hostName}', encodeURIComponent(target.hostName))
      .replaceAll(
        '{hostId}',
        target.hostId != null ? encodeURIComponent(String(target.hostId)) : '',
      )
      .replaceAll(
        '{serviceId}',
        target.serviceId != null ? encodeURIComponent(String(target.serviceId)) : '',
      )
      .replaceAll(
        '{serviceName}',
        target.serviceName ? encodeURIComponent(target.serviceName) : '',
      );
  }

  const filterObj = {
    id: '',
    name: '',
    criterias: [
      { name: 'search', value: `h.name:${target.hostName}` },
      { name: 'resource_types', value: [] as string[] },
      { name: 'states', value: [] as string[] },
      { name: 'statuses', value: [] as string[] },
    ],
  };

  let detailsParam = '';
  if (target.hostId != null && Number.isFinite(target.hostId)) {
    const apiBaseFull = buildCentreonApiBase(originBase, config.apiVersion || 'latest');
    let apiPath = '/centreon/api/latest';
    try {
      apiPath = new URL(apiBaseFull).pathname;
    } catch {
      // Keep default path
    }

    const detailsObj =
      target.serviceId != null && Number.isFinite(target.serviceId)
        ? {
            id: target.serviceId,
            parentId: target.hostId,
            parentType: 'host',
            type: 'service',
            resourcesDetailsEndpoint: `${apiPath}/monitoring/resources/hosts/${target.hostId}/services/${target.serviceId}`,
            selectedTimePeriodId: 'last_24_hours',
            tab: 'details',
            tabParameters: {},
            uuid: `h${target.hostId}-s${target.serviceId}`,
          }
        : {
            id: target.hostId,
            type: 'host',
            resourcesDetailsEndpoint: `${apiPath}/monitoring/resources/hosts/${target.hostId}`,
            selectedTimePeriodId: 'last_24_hours',
            tab: 'services',
            tabParameters: {},
            uuid: `h${target.hostId}`,
          };

    detailsParam = `&details=${encodeURIComponent(JSON.stringify(detailsObj))}`;
  }

  return `${webBase}/monitoring/resources?filter=${encodeURIComponent(JSON.stringify(filterObj))}${detailsParam}`;
}
