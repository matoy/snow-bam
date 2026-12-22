import {
  LEGACY_CENTREON_DEEP_LINK_TEMPLATE,
  normalizeCentreonHostStatus,
  normalizeCentreonServiceStatus,
  type CentreonConfig,
  type CentreonServiceCheck,
} from '@snow-bam/shared';
import { sanitizeExternalUrl, stripTrailingSlash } from '../../security/url.js';
import { formatHttpError, requestWithTls } from '../../security/http-client.js';
import type {
  CentreonConnector,
  CentreonDowntimePayload,
  CentreonFetchProgress,
  CentreonHostSnapshot,
} from './types.js';

interface CentreonCredentials {
  password: string | null;
  apiToken: string | null;
}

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

/**
 * Live connector targeting Centreon 26.10+ REST API v2 (configurable version segment).
 */
export class LiveCentreonConnector implements CentreonConnector {
  private readonly baseUrl: string;
  private cachedToken: string | null = null;

  constructor(
    private readonly config: CentreonConfig,
    private readonly credentials: CentreonCredentials,
  ) {
    const cleaned = sanitizeExternalUrl(config.baseUrl);
    if (!cleaned) {
      throw new Error('Invalid or missing Centreon base URL');
    }
    this.baseUrl = stripTrailingSlash(cleaned);
  }

  private apiBase(): string {
    return buildCentreonApiBase(this.baseUrl, this.config.apiVersion);
  }

  private async getToken(forceRefresh = false): Promise<string> {
    if (this.config.authMode === 'api_token') {
      if (!this.credentials.apiToken) {
        throw new Error('Centreon API token is not configured');
      }
      return this.credentials.apiToken;
    }

    if (this.cachedToken && !forceRefresh) {
      return this.cachedToken;
    }

    const resp = await requestWithTls(`${this.apiBase()}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        security: {
          credentials: {
            login: this.config.username,
            password: this.credentials.password ?? '',
          },
        },
      }),
      timeoutMs: 15_000,
      verifyTls: this.config.verifyTls,
      customCaCertPem: this.config.customCaCertPem,
    });
    if (!resp.ok) {
      throw new Error(`Centreon login failed: HTTP ${resp.status}`);
    }
    const json = await resp.json<{ security?: { token?: string } }>();
    const token = json.security?.token;
    if (!token) throw new Error('Centreon login response missing token');
    this.cachedToken = token;
    return token;
  }

  private async request<T>(
    path: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
    retried = false,
  ): Promise<T> {
    const token = await this.getToken(retried);
    const resp = await requestWithTls(`${this.apiBase()}${path}`, {
      method: init?.method,
      body: init?.body,
      headers: {
        'Content-Type': 'application/json',
        'X-AUTH-TOKEN': token,
        ...(init?.headers ?? {}),
      },
      timeoutMs: 30_000,
      verifyTls: this.config.verifyTls,
      customCaCertPem: this.config.customCaCertPem,
    });
    if (resp.status === 401 && this.config.authMode === 'credentials' && !retried) {
      return this.request<T>(path, init, true);
    }
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`Centreon API error ${path}: HTTP ${resp.status} ${text.slice(0, 200)}`);
    }
    if (resp.status === 204) return undefined as T;
    return resp.json<T>();
  }

  buildDeepLink(hostName: string, hostId?: number | null): string | null {
    return buildCentreonDeepLink(this.config, { hostName, hostId });
  }

  async testConnection() {
    try {
      const types = encodeURIComponent('["host"]');
      const res = await this.request<{
        result?: CentreonResourceDto[];
        meta?: { total?: number; is_approximate?: boolean };
      }>(`/monitoring/resources?types=${types}&limit=5`);
      let hostCount = res.meta?.total ?? res.result?.length ?? 0;
      if (res.meta?.is_approximate) {
        try {
          const exact = await this.request<{ meta?: { total?: number } }>(
            '/monitoring/hosts?limit=1',
          );
          if (typeof exact.meta?.total === 'number') {
            hostCount = exact.meta.total;
          }
        } catch {
          // Keep approximate count if /monitoring/hosts is restricted by ACLs
        }
      }
      return {
        ok: true,
        message: 'Connected to Centreon 26.10 REST API v2',
        hostCount,
      };
    } catch (err) {
      return {
        ok: false,
        message: formatHttpError(err) || 'Centreon connection failed',
      };
    }
  }

  private mapResourcesToSnapshots(resources: CentreonResourceDto[]): CentreonHostSnapshot[] {
    return mapCentreonResourcesToSnapshots(resources, this.config);
  }

  private async fetchResourcesPaged(
    baseQuery: string,
    pageSize = 1000,
    onProgress?: (p: CentreonFetchProgress) => void | Promise<void>,
    concurrency = 1,
  ): Promise<CentreonResourceDto[]> {
    const all: CentreonResourceDto[] = [];
    const hostIds = new Set<number>();
    let servicesCount = 0;
    const maxPages = 500;

    const recordRows = (rows: CentreonResourceDto[]) => {
      for (const r of rows) {
        all.push(r);
        if (r.type === 'host') hostIds.add(r.id);
        else if (r.type === 'service') {
          servicesCount += 1;
          if (r.parent?.id) hostIds.add(r.parent.id);
        }
      }
    };

    const fetchOnePage = (page: number) =>
      this.request<{
        result?: CentreonResourceDto[];
        meta?: { total?: number; limit?: number; page?: number; is_approximate?: boolean };
      }>(`/monitoring/resources?${baseQuery}&limit=${pageSize}&page=${page}`);

    // Fetch page 1 first to inspect limit, total, and is_approximate before launching waves
    const firstRes = await fetchOnePage(1);
    const firstRows = firstRes.result ?? [];
    recordRows(firstRows);

    let effectiveLimit = firstRes.meta?.limit ?? pageSize;
    let total = firstRes.meta?.total;
    let isApproximate = Boolean(firstRes.meta?.is_approximate);
    let totalPages =
      !isApproximate && typeof total === 'number' && total > 0
        ? Math.max(1, Math.ceil(total / effectiveLimit))
        : firstRows.length < effectiveLimit
          ? 1
          : 2;

    if (onProgress) {
      await onProgress({
        page: 1,
        totalPages,
        resourcesFetched: all.length,
        hostsCount: hostIds.size,
        servicesCount,
        isApproximate,
      });
    }

    if (
      firstRows.length === 0 ||
      firstRows.length < effectiveLimit ||
      (!isApproximate && typeof total === 'number' && 1 >= totalPages)
    ) {
      return all;
    }

    const waveSize = Math.max(1, Math.floor(concurrency));
    if (waveSize <= 1) {
      for (let page = 2; page <= maxPages; page += 1) {
        const res = await fetchOnePage(page);
        const rows = res.result ?? [];
        recordRows(rows);

        effectiveLimit = res.meta?.limit ?? pageSize;
        total = res.meta?.total;
        isApproximate = Boolean(res.meta?.is_approximate);
        totalPages =
          !isApproximate && typeof total === 'number' && total > 0
            ? Math.max(1, Math.ceil(total / effectiveLimit))
            : rows.length < effectiveLimit
              ? page
              : page + 1;

        if (onProgress) {
          await onProgress({
            page,
            totalPages,
            resourcesFetched: all.length,
            hostsCount: hostIds.size,
            servicesCount,
            isApproximate,
          });
        }

        if (rows.length === 0 || rows.length < effectiveLimit) break;
        if (!isApproximate && typeof total === 'number' && page >= totalPages) break;
      }
      return all;
    }

    for (let nextPage = 2; nextPage <= maxPages;) {
      const waveEnd =
        !isApproximate && typeof total === 'number'
          ? Math.min(maxPages, totalPages, nextPage + waveSize - 1)
          : Math.min(maxPages, nextPage + waveSize - 1);
      if (waveEnd < nextPage) break;

      const pageNumbers: number[] = [];
      for (let p = nextPage; p <= waveEnd; p += 1) pageNumbers.push(p);

      const waveResponses = await Promise.all(pageNumbers.map((p) => fetchOnePage(p)));
      let done = false;
      let lastProcessedPage = nextPage;

      for (let i = 0; i < pageNumbers.length; i += 1) {
        const page = pageNumbers[i]!;
        const res = waveResponses[i]!;
        const rows = res.result ?? [];
        recordRows(rows);
        lastProcessedPage = page;

        effectiveLimit = res.meta?.limit ?? pageSize;
        total = res.meta?.total;
        isApproximate = Boolean(res.meta?.is_approximate);
        totalPages =
          !isApproximate && typeof total === 'number' && total > 0
            ? Math.max(1, Math.ceil(total / effectiveLimit))
            : rows.length < effectiveLimit
              ? page
              : page + 1;

        if (
          rows.length === 0 ||
          rows.length < effectiveLimit ||
          (!isApproximate && typeof total === 'number' && page >= totalPages)
        ) {
          done = true;
          break;
        }
      }

      if (onProgress) {
        await onProgress({
          page: lastProcessedPage,
          totalPages,
          resourcesFetched: all.length,
          hostsCount: hostIds.size,
          servicesCount,
          isApproximate,
        });
      }

      if (done) break;
      nextPage = waveEnd + 1;
    }

    return all;
  }

  async fetchAllHostsWithServices(
    onProgress?: (p: CentreonFetchProgress) => void | Promise<void>,
  ): Promise<CentreonHostSnapshot[]> {
    const types = encodeURIComponent('["host","service"]');
    const concurrency = Math.max(1, Math.min(16, Math.floor(this.config.syncConcurrency ?? 8)));
    const resources = await this.fetchResourcesPaged(
      `types=${types}`,
      1000,
      onProgress,
      concurrency,
    );
    return this.mapResourcesToSnapshots(resources);
  }

  async fetchHostsByIds(hostIds: number[]): Promise<CentreonHostSnapshot[]> {
    const unique = Array.from(new Set(hostIds.filter((id) => Number.isFinite(id))));
    if (unique.length === 0) return [];
    const types = encodeURIComponent('["host","service"]');
    const allResources: CentreonResourceDto[] = [];
    for (let i = 0; i < unique.length; i += 40) {
      const chunk = unique.slice(i, i + 40);
      const chunkSet = new Set(chunk);
      const search = encodeURIComponent(
        JSON.stringify({
          $or: [{ parent_id: { $in: chunk } }, { id: { $in: chunk } }],
        }),
      );
      const rows = await this.fetchResourcesPaged(`types=${types}&search=${search}`, 500);
      for (const r of filterResourcesByHostIds(rows, chunkSet)) {
        allResources.push(r);
      }
    }
    return this.mapResourcesToSnapshots(allResources);
  }

  async searchHosts(query: string, limit = 25): Promise<CentreonHostSnapshot[]> {
    const types = encodeURIComponent('["host","service"]');
    const trimmed = query.trim();
    const pageLimit = trimmed
      ? Math.min(500, Math.max(limit * 20, 100))
      : Math.min(500, Math.max(limit * 10, 100));
    const search = trimmed
      ? `&search=${encodeURIComponent(JSON.stringify({ 'h.name': { $lk: `%${trimmed}%` } }))}`
      : '';
    const res = await this.request<{ result?: CentreonResourceDto[] }>(
      `/monitoring/resources?types=${types}&limit=${pageLimit}${search}`,
    );
    return this.mapResourcesToSnapshots(res.result ?? []).slice(0, limit);
  }

  /**
   * Uses Centreon 26.10 bulk downtime endpoint: POST /api/latest/monitoring/resources/downtime
   */
  async scheduleDowntime(
    payload: CentreonDowntimePayload,
  ): Promise<{ ok: boolean; appliedCount: number }> {
    const startMs = new Date(payload.startTime).getTime();
    const endMs = new Date(payload.endTime).getTime();
    const durationSec = Math.max(60, Math.round((endMs - startMs) / 1000));

    const hostTargets = payload.resources.filter((r) => r.type === 'host');
    const serviceTargets = payload.resources.filter((r) => r.type === 'service');
    let appliedCount = 0;

    if (hostTargets.length > 0) {
      await this.request('/monitoring/resources/downtime', {
        method: 'POST',
        body: JSON.stringify({
          downtime: {
            start_time: new Date(payload.startTime).toISOString(),
            end_time: new Date(payload.endTime).toISOString(),
            is_fixed: true,
            duration: durationSec,
            comment: payload.comment,
            with_services: payload.withServices,
          },
          resources: hostTargets.map((t) => ({ type: 'host', id: t.id })),
        }),
      });
      appliedCount += hostTargets.length;
    }

    if (serviceTargets.length > 0) {
      await this.request('/monitoring/resources/downtime', {
        method: 'POST',
        body: JSON.stringify({
          downtime: {
            start_time: new Date(payload.startTime).toISOString(),
            end_time: new Date(payload.endTime).toISOString(),
            is_fixed: true,
            duration: durationSec,
            comment: payload.comment,
            with_services: false,
          },
          resources: serviceTargets.map((t) => ({
            type: 'service',
            id: t.id,
            parent: { id: t.parentHostId },
          })),
        }),
      });
      appliedCount += serviceTargets.length;
    }

    return { ok: true, appliedCount };
  }
}
