import type { CentreonConfig } from '@snow-bam/shared';
import { sanitizeExternalUrl, stripTrailingSlash } from '../../security/url.js';
import { formatHttpError, requestWithTls } from '../../security/http-client.js';
import type {
  CentreonConnector,
  CentreonDowntimePayload,
  CentreonFetchProgress,
  CentreonHostSnapshot,
} from './types.js';
import {
  filterResourcesByHostIds,
  mapCentreonResourcesToSnapshots,
  type CentreonResourceDto,
} from './mapper.js';
import {
  buildCentreonApiBase,
  buildCentreonDeepLink,
  LEGACY_CENTREON_DEEP_LINK_TEMPLATE,
  type CentreonDeepLinkTarget,
} from './urls.js';

export {
  buildCentreonApiBase,
  buildCentreonDeepLink,
  filterResourcesByHostIds,
  LEGACY_CENTREON_DEEP_LINK_TEMPLATE,
  mapCentreonResourcesToSnapshots,
  type CentreonDeepLinkTarget,
  type CentreonResourceDto,
};

interface CentreonCredentials {
  password: string | null;
  apiToken: string | null;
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

    if (this.cachedToken && !forceRefresh) return this.cachedToken;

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
    if (!resp.ok) throw new Error(`Centreon login failed: HTTP ${resp.status}`);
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
          if (typeof exact.meta?.total === 'number') hostCount = exact.meta.total;
        } catch {
          // Keep approximate count if /monitoring/hosts is restricted by ACLs
        }
      }
      return { ok: true, message: 'Connected to Centreon 26.10 REST API v2', hostCount };
    } catch (err) {
      return { ok: false, message: formatHttpError(err) || 'Centreon connection failed' };
    }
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

    const computeTotalPages = (
      page: number,
      rowCount: number,
      effLimit: number,
      metaTotal: number | undefined,
      isApprox: boolean,
    ) =>
      !isApprox && typeof metaTotal === 'number' && metaTotal > 0
        ? Math.max(1, Math.ceil(metaTotal / effLimit))
        : rowCount < effLimit
          ? page
          : page + 1;

    const firstRes = await fetchOnePage(1);
    const firstRows = firstRes.result ?? [];
    recordRows(firstRows);

    let effectiveLimit = firstRes.meta?.limit ?? pageSize;
    let total = firstRes.meta?.total;
    let isApproximate = Boolean(firstRes.meta?.is_approximate);
    let totalPages = computeTotalPages(1, firstRows.length, effectiveLimit, total, isApproximate);

    await onProgress?.({
      page: 1,
      totalPages,
      resourcesFetched: all.length,
      hostsCount: hostIds.size,
      servicesCount,
      isApproximate,
    });

    if (
      firstRows.length === 0 ||
      firstRows.length < effectiveLimit ||
      (!isApproximate && typeof total === 'number' && 1 >= totalPages)
    ) {
      return all;
    }

    const waveSize = Math.max(1, Math.floor(concurrency));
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
        totalPages = computeTotalPages(page, rows.length, effectiveLimit, total, isApproximate);

        if (
          rows.length === 0 ||
          rows.length < effectiveLimit ||
          (!isApproximate && typeof total === 'number' && page >= totalPages)
        ) {
          done = true;
          break;
        }
      }

      await onProgress?.({
        page: lastProcessedPage,
        totalPages,
        resourcesFetched: all.length,
        hostsCount: hostIds.size,
        servicesCount,
        isApproximate,
      });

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
    return mapCentreonResourcesToSnapshots(resources, this.config);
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
        JSON.stringify({ $or: [{ parent_id: { $in: chunk } }, { id: { $in: chunk } }] }),
      );
      const rows = await this.fetchResourcesPaged(`types=${types}&search=${search}`, 500);
      for (const r of filterResourcesByHostIds(rows, chunkSet)) allResources.push(r);
    }
    return mapCentreonResourcesToSnapshots(allResources, this.config);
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
    return mapCentreonResourcesToSnapshots(res.result ?? [], this.config).slice(0, limit);
  }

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
