import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MockSnowConnector } from './connectors/servicenow/mock.js';
import { MockCentreonConnector, resetMockCentreonState } from './connectors/centreon/mock.js';
import {
  CatalogFiltersSchema,
  DbSnapshotConfigSchema,
  DEFAULT_DIAGRAM_MONITORING_RULES,
  DowntimeExecuteRequestSchema,
  LEGACY_CENTREON_DEEP_LINK_TEMPLATE,
  ServiceNowConfigSchema,
  UI_BRANDING_PRESETS,
  UiBrandingConfigSchema,
  classifyCmdbItem,
  extractDeviceType,
  formatMaskedSecretPreview,
  inferIconKey,
  isMaskedOrEmpty,
  matchesClassFilterList,
  resolveEffectiveCmdbSchema,
  syncLegacyTablesFromSchema,
} from '@snow-bam/shared';
import {
  LiveCentreonConnector,
  buildCentreonApiBase,
  buildCentreonDeepLink,
  filterResourcesByHostIds,
  mapCentreonResourcesToSnapshots,
  type CentreonResourceDto,
} from './connectors/centreon/live.js';
import type { CentreonConfig } from '@snow-bam/shared';
import {
  HttpStatusError,
  LiveSnowConnector,
  formatUtcForSnow,
  isRetiredOperationalStatus,
  parseSnowDateToIso,
  runAdaptiveChunks,
  runWithConcurrency,
} from './connectors/servicenow/live.js';
import { resolveEnvUsedFor } from './routes/domains.routes.js';
import { SnowHttpClient } from './connectors/servicenow/client.js';
import { autoMatchHostIndexed, buildCentreonCacheIndex } from './services/diagram.service.js';
import { validateLogoDataUrl } from './services/settings.service.js';
import { parseDatabaseBackupInput } from './services/backup.service.js';
import { normalizeManagedByGroupFilters } from './routes/governance.routes.js';

describe('Mock connectors (ServiceNow CMDB & Centreon 26.10)', () => {
  beforeAll(() => {
    resetMockCentreonState();
  });

  afterAll(() => {
    resetMockCentreonState();
  });

  it('traverses reverse Hosted on::Hosts (Database parent -> Server child) and VPN generic cmdb_ci', async () => {
    const snow = new MockSnowConnector();
    const graph = await snow.fetchAppGraph('ba-ecommerce-001');
    expect(graph).not.toBeNull();

    const componentSysIds = new Set(graph!.components.map((c) => c.sysId));
    expect(componentSysIds.has('ci-srv-db-01')).toBe(true);
    expect(componentSysIds.has('ci-db-orders-pg')).toBe(true);
    expect(componentSysIds.has('ci-net-stack-01')).toBe(true);
    expect(componentSysIds.has('ci-net-sw-01')).toBe(true);
    expect(componentSysIds.has('ci-net-sw-02')).toBe(true);
    expect(componentSysIds.has('ci-vpn-hq-cloud')).toBe(true);

    const vpn = graph!.components.find((c) => c.sysId === 'ci-vpn-hq-cloud');
    expect(vpn?.sysClassName).toBe('cmdb_ci');
    expect(vpn?.category).toBe('VPN-S2S');
    expect(vpn?.kind).toBe('vpn');
  });

  it('validates approved vs unapproved Change Requests', async () => {
    const snow = new MockSnowConnector();
    const approved = await snow.lookupChangeRequest('CHG0012345');
    expect(approved?.isApproved).toBe(true);
    expect(approved?.startDate).toBeTruthy();
    expect(approved?.endDate).toBeTruthy();

    const unapproved = await snow.lookupChangeRequest('CHG0099999');
    expect(unapproved?.isApproved).toBe(false);
    expect(unapproved?.rejectionReason).toBeTruthy();

    expect(await snow.lookupChangeRequest('CHG0000000')).toBeNull();
  });

  it('supports configurable IT Owner lookup level and field', async () => {
    const snow = new MockSnowConnector();
    const fromApp = await snow.resolveItOwner(
      'ba-ecommerce-001',
      'bs-ecom-preprod',
      'business_app',
      'owned_by',
    );
    expect(fromApp.email).toBe('alice.martin@example.com');
    expect(fromApp.fromLevel).toBe('business_app');

    const fromEnv = await snow.resolveItOwner(
      'ba-ecommerce-001',
      'bs-ecom-preprod',
      'business_service',
      'owned_by',
    );
    expect(fromEnv.email).toBe('emma.lopez@example.com');
    expect(fromEnv.fromLevel).toBe('business_service');

    // Independent fields + email-missing fallback from Business Service to Business App
    const fallbackOwner = await snow.resolveItOwner(
      'ba-ecommerce-001',
      'bs-ecom-preprod',
      'business_service_then_app',
      {
        businessAppField: 'u_ba_owner',
        businessServiceField: 'u_bs_owner',
      },
    );
    expect(fallbackOwner.email).toBe('ba.owner@example.com');
    expect(fallbackOwner.fromLevel).toBe('business_app');
    expect(fallbackOwner.fromField).toBe('u_ba_owner');
  });

  it('applies Centreon 26.10 downtime cleanly to mock hosts and services', async () => {
    const centreon = new MockCentreonConnector();
    const before = await centreon.fetchHostsByIds([102]);
    expect(before[0]?.hostStatus).toBe('CRITICAL');
    expect(before[0]?.inDowntime).toBe(false);

    const res = await centreon.scheduleDowntime({
      startTime: new Date().toISOString(),
      endTime: new Date(Date.now() + 3600_000).toISOString(),
      comment: 'CHG0012345 patching',
      withServices: true,
      resources: [{ type: 'host', id: 102 }],
    });
    expect(res.ok).toBe(true);
    expect(res.appliedCount).toBe(1);

    const after = await centreon.fetchHostsByIds([102]);
    expect(after[0]?.inDowntime).toBe(true);
    expect(after[0]?.services.every((s) => s.inDowntime)).toBe(true);
  });

  it('builds Centreon API base URL with configurable version segment and blocks traversal', () => {
    expect(buildCentreonApiBase('https://centreon.example.com', 'latest')).toBe(
      'https://centreon.example.com/centreon/api/latest',
    );
    expect(buildCentreonApiBase('https://centreon.example.com/', 'v26.10')).toBe(
      'https://centreon.example.com/centreon/api/v26.10',
    );
    expect(buildCentreonApiBase('https://centreon.example.com/centreon/', '/v27.04/')).toBe(
      'https://centreon.example.com/centreon/api/v27.04',
    );
    expect(buildCentreonApiBase('https://centreon.example.com', 'api/v25.10')).toBe(
      'https://centreon.example.com/centreon/api/v25.10',
    );
    expect(() => buildCentreonApiBase('https://centreon.example.com', '../admin')).toThrow();
    expect(() => buildCentreonApiBase('https://centreon.example.com', 'v26 10')).toThrow();
  });

  it('normalizes ServiceNow UTC timestamps and lists approved upcoming CHGs sorted by startDate', async () => {
    expect(parseSnowDateToIso('2026-12-22 10:30:00')).toBe('2026-12-22T10:30:00.000Z');
    expect(parseSnowDateToIso('2026-12-22T10:30:00Z')).toBe('2026-12-22T10:30:00.000Z');
    expect(parseSnowDateToIso('')).toBeNull();
    expect(parseSnowDateToIso(null)).toBeNull();
    expect(formatUtcForSnow(new Date('2026-12-22T10:30:05.000Z'))).toBe('2026-12-22 10:30:05');

    const snow = new MockSnowConnector();
    const upcoming = await snow.listUpcomingChangeRequests();
    const numbers = upcoming.map((c) => c.number);
    expect(numbers).toEqual(['CHG0067890', 'CHG0012345', 'CHG0054321']);
    expect(numbers).not.toContain('CHG0099999');
    expect(upcoming.find((c) => c.number === 'CHG0012345')?.cmdbCiSysId).toBe('bs-ecom-prod');
    expect(upcoming.find((c) => c.number === 'CHG0067890')?.cmdbCiName).toBe('f5-ecom-lb-01');
  });

  it('chunks large sys_id lists by 80 and adaptively halves chunks on HTTP 414', async () => {
    const ids = Array.from({ length: 185 }, (_, i) => `sys_${i}`);
    const seenChunkSizes: number[] = [];

    const out = await runAdaptiveChunks(ids, 80, 10, async (chunk) => {
      seenChunkSizes.push(chunk.length);
      if (chunk.length > 25) {
        throw new HttpStatusError(414, 'ServiceNow Table API error: HTTP 414');
      }
      return chunk.map((x) => `ok:${x}`);
    });

    expect(out.length).toBe(185);
    expect(out[0]).toBe('ok:sys_0');
    expect(out[184]).toBe('ok:sys_184');
    expect(seenChunkSizes[0]).toBe(80);
    expect(seenChunkSizes).toContain(40);
    expect(seenChunkSizes).toContain(20);
  });

  it('builds Centreon 26.10 Resources Status deep-links without /centreon duplication or stale filter format', () => {
    const hostUrl = buildCentreonDeepLink(
      {
        baseUrl: 'https://centreon.example.com/centreon/',
        apiVersion: 'v26.10',
        deepLinkTemplate: '',
      },
      { hostName: 'web-01', hostId: 42 },
    );
    expect(hostUrl).toBeTruthy();
    const parsedHost = new URL(hostUrl!);
    expect(parsedHost.pathname).toBe('/centreon/monitoring/resources');
    const filter = JSON.parse(parsedHost.searchParams.get('filter')!);
    expect(filter.criterias[0]).toEqual({ name: 'search', value: 'h.name:web-01' });
    const details = JSON.parse(parsedHost.searchParams.get('details')!);
    expect(details.id).toBe(42);
    expect(details.tab).toBe('services');
    expect(details.resourcesDetailsEndpoint).toBe(
      '/centreon/api/v26.10/monitoring/resources/hosts/42',
    );

    // Legacy template automatically upgrades to the smart Centreon 26.10 builder
    const upgraded = buildCentreonDeepLink(
      {
        baseUrl: 'https://centreon.example.com',
        apiVersion: 'latest',
        deepLinkTemplate: LEGACY_CENTREON_DEEP_LINK_TEMPLATE,
      },
      { hostName: 'db-01', hostId: 99, serviceId: 777, serviceName: 'PG-Ping' },
    );
    const parsedSvc = new URL(upgraded!);
    const svcDetails = JSON.parse(parsedSvc.searchParams.get('details')!);
    expect(svcDetails.type).toBe('service');
    expect(svcDetails.parentId).toBe(99);
    expect(svcDetails.id).toBe(777);
    expect(svcDetails.tab).toBe('details');

    // Custom template substitutes placeholders
    const custom = buildCentreonDeepLink(
      {
        baseUrl: 'https://centreon.example.com',
        apiVersion: 'latest',
        deepLinkTemplate: '{baseUrl}/centreon/custom?h={hostName}&id={hostId}',
      },
      { hostName: 'app 01', hostId: 5 },
    );
    expect(custom).toBe('https://centreon.example.com/centreon/custom?h=app%2001&id=5');
  });

  it('continues Centreon pagination when meta.is_approximate is true until a partial page arrives', async () => {
    const config: CentreonConfig = {
      diagramMonitoring: DEFAULT_DIAGRAM_MONITORING_RULES,
      baseUrl: 'https://centreon.example.com',
      apiVersion: 'latest',
      authMode: 'api_token',
      username: '',
      verifyTls: true,
      customCaCertPem: '',
      deepLinkTemplate: '',
      autoMatch: {
        enabled: true,
        sourceFields: ['name', 'fqdn', 'ip_address'],
        targetFields: ['name', 'alias', 'address'],
        caseInsensitive: true,
        stripDomain: true,
      },
    };
    const connector = new LiveCentreonConnector(config, { password: null, apiToken: 'tok-test' });
    const requestedPaths: string[] = [];

    const pages: Record<number, { result: CentreonResourceDto[]; meta: Record<string, unknown> }> =
      {
        1: {
          meta: { page: 1, limit: 2, total: 2, is_approximate: true },
          result: [
            { id: 10, type: 'host', name: 'app-prod-01', status: { name: 'UP' } },
            {
              id: 101,
              type: 'service',
              name: 'Ping',
              parent: { id: 10, name: 'app-prod-01' },
              status: { name: 'OK' },
            },
          ],
        },
        2: {
          meta: { page: 2, limit: 2, total: 2, is_approximate: true },
          result: [
            { id: 20, type: 'host', name: 'srv-other-02', status: { name: 'UP' } },
            {
              id: 201,
              type: 'service',
              name: 'CPU',
              parent: { id: 20, name: 'srv-other-02' },
              status: { name: 'OK' },
            },
          ],
        },
        3: {
          meta: { page: 3, limit: 2, total: 2, is_approximate: true },
          result: [{ id: 30, type: 'host', name: 'db-prod-03', status: { name: 'UP' } }],
        },
      };

    (connector as unknown as { request: (path: string) => Promise<unknown> }).request = async (
      path: string,
    ) => {
      requestedPaths.push(path);
      const url = new URL(`https://centreon.example.com${path}`);
      const pageNum = Number(url.searchParams.get('page') ?? '1');
      return pages[pageNum] ?? { result: [], meta: { page: pageNum, limit: 2 } };
    };

    const progressFlags: boolean[] = [];
    const hosts = await connector.fetchAllHostsWithServices((p) => {
      progressFlags.push(Boolean(p.isApproximate));
    });

    // Page 1, then default parallel wave of 8 [2..9] stopping at partial page 3
    expect(requestedPaths.length).toBe(9);
    expect(hosts.map((h) => h.hostName)).toEqual(['app-prod-01', 'srv-other-02', 'db-prod-03']);
    expect(progressFlags).toEqual([true, true]);
  });

  it('uses Centreon 26.10 $or search in fetchHostsByIds and drops colliding service IDs', async () => {
    const config: CentreonConfig = {
      diagramMonitoring: DEFAULT_DIAGRAM_MONITORING_RULES,
      baseUrl: 'https://centreon.example.com',
      apiVersion: 'latest',
      authMode: 'api_token',
      username: '',
      verifyTls: true,
      customCaCertPem: '',
      deepLinkTemplate: '',
      autoMatch: {
        enabled: true,
        sourceFields: ['name', 'fqdn', 'ip_address'],
        targetFields: ['name', 'alias', 'address'],
        caseInsensitive: true,
        stripDomain: true,
      },
    };
    const connector = new LiveCentreonConnector(config, { password: null, apiToken: 'tok-test' });
    const requestedPaths: string[] = [];

    (connector as unknown as { request: (path: string) => Promise<unknown> }).request = async (
      path: string,
    ) => {
      requestedPaths.push(path);
      return {
        meta: { page: 1, limit: 500, total: 3, is_approximate: false },
        result: [
          { id: 42, type: 'host', name: 'app-prod-01', fqdn: '10.0.0.42', status: { name: 'UP' } },
          {
            id: 4201,
            type: 'service',
            name: 'HTTP',
            parent: { id: 42, name: 'app-prod-01' },
            status: { name: 'OK' },
          },
          {
            id: 42,
            type: 'service',
            name: 'Unrelated-Colliding-Service',
            parent: { id: 999, name: 'srv-other-02' },
            status: { name: 'CRITICAL' },
          },
        ],
      };
    };

    const hosts = await connector.fetchHostsByIds([42]);
    expect(requestedPaths.length).toBe(1);
    expect(requestedPaths[0]).not.toContain('host_ids');
    const url = new URL(`https://centreon.example.com${requestedPaths[0]}`);
    const parsedSearch = JSON.parse(url.searchParams.get('search') ?? '{}');
    expect(parsedSearch).toEqual({
      $or: [{ parent_id: { $in: [42] } }, { id: { $in: [42] } }],
    });

    expect(hosts.length).toBe(1);
    expect(hosts[0]?.hostId).toBe(42);
    expect(hosts[0]?.services.map((s) => s.serviceId)).toEqual([4201]);

    const filtered = filterResourcesByHostIds(
      [
        { id: 42, type: 'host', name: 'app-prod-01' },
        { id: 42, type: 'service', name: 'Stray', parent: { id: 999, name: 'other' } },
        { id: 77, type: 'service', name: 'Ping', parent: { id: 42, name: 'app-prod-01' } },
      ],
      new Set([42]),
    );
    expect(filtered.map((r) => `${r.type}:${r.id}`)).toEqual(['host:42', 'service:77']);
  });

  it('deduplicates service checks across pages and backfills host metadata on late host rows', () => {
    const snapshots = mapCentreonResourcesToSnapshots(
      [
        {
          id: 501,
          type: 'service',
          name: 'Ping',
          parent: { id: 50, name: 'app-prod-01' },
          status: { name: 'WARNING' },
          information: 'old sample',
        },
        {
          id: 50,
          type: 'host',
          name: 'app-prod-01',
          alias: 'Application Prod 01',
          fqdn: '10.0.0.50',
          status: { name: 'UP' },
          information: 'Host OK',
        },
        {
          id: 501,
          type: 'service',
          name: 'Ping',
          parent: { id: 50, name: 'app-prod-01' },
          status: { name: 'OK' },
          information: 'fresh sample',
        },
      ],
      {
        baseUrl: 'https://centreon.example.com',
        apiVersion: 'latest',
        deepLinkTemplate: '',
      },
    );

    expect(snapshots.length).toBe(1);
    expect(snapshots[0]?.hostAlias).toBe('Application Prod 01');
    expect(snapshots[0]?.hostAddress).toBe('10.0.0.50');
    expect(snapshots[0]?.hostStatus).toBe('OK');
    expect(snapshots[0]?.services.length).toBe(1);
    expect(snapshots[0]?.services[0]?.status).toBe('OK');
    expect(snapshots[0]?.services[0]?.output).toBe('fresh sample');
  });

  it('fetches Centreon pages in parallel waves with is_approximate=true and stops at partial page', async () => {
    const config: CentreonConfig = {
      diagramMonitoring: DEFAULT_DIAGRAM_MONITORING_RULES,
      baseUrl: 'https://centreon.example.com',
      apiVersion: 'latest',
      authMode: 'api_token',
      username: '',
      verifyTls: true,
      customCaCertPem: '',
      deepLinkTemplate: '',
      autoMatch: {
        enabled: true,
        sourceFields: ['name', 'fqdn', 'ip_address'],
        targetFields: ['name', 'alias', 'address'],
        caseInsensitive: true,
        stripFqdnDomain: true,
      },
      downtimeSuppressesCritical: false,
      autoSyncEnabled: true,
      pollingIntervalSeconds: 300,
      syncConcurrency: 4,
    };
    const connector = new LiveCentreonConnector(config, { password: null, apiToken: 'tok-test' });
    const requestedPages: number[] = [];

    (connector as unknown as { request: (path: string) => Promise<unknown> }).request = async (
      path: string,
    ) => {
      const url = new URL(`https://centreon.example.com${path}`);
      const pageNum = Number(url.searchParams.get('page') ?? '1');
      requestedPages.push(pageNum);
      if (pageNum <= 6) {
        return {
          meta: { page: pageNum, limit: 1000, total: 1000, is_approximate: true },
          result: Array.from({ length: 1000 }, (_, i) => ({
            id: pageNum * 10000 + i,
            type: 'host' as const,
            name: `host-p${pageNum}-${i}`,
            status: { name: 'UP' },
          })),
        };
      }
      if (pageNum === 7) {
        return {
          meta: { page: 7, limit: 1000, total: 1000, is_approximate: true },
          result: [{ id: 70001, type: 'host', name: 'host-final', status: { name: 'UP' } }],
        };
      }
      return {
        meta: { page: pageNum, limit: 1000, total: 1000, is_approximate: true },
        result: [],
      };
    };

    const hosts = await connector.fetchAllHostsWithServices();
    expect(hosts.length).toBe(6001);
    expect(hosts.some((h) => h.hostName === 'host-final')).toBe(true);
    // Page 1, wave 1 (2..5), wave 2 (6..9)
    expect(requestedPages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('runs bounded concurrency helpers preserving order and adaptive HTTP 414 halving', async () => {
    let active = 0;
    let maxActive = 0;
    const nums = [1, 2, 3, 4, 5, 6, 7, 8];
    const mapped = await runWithConcurrency(nums, 3, async (n) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 10));
      active -= 1;
      return n * 10;
    });
    expect(mapped).toEqual([10, 20, 30, 40, 50, 60, 70, 80]);
    expect(maxActive).toBeLessThanOrEqual(3);

    const ids = Array.from({ length: 170 }, (_, i) => `ci_${i}`);
    const out = await runAdaptiveChunks(
      ids,
      80,
      10,
      async (chunk) => {
        if (chunk.length > 30) throw new HttpStatusError(414, 'HTTP 414');
        return chunk.map((x) => `ok:${x}`);
      },
      4,
    );
    expect(out.length).toBe(170);
    expect(out[0]).toBe('ok:ci_0');
    expect(out[169]).toBe('ok:ci_169');
  });

  it('matches cached Centreon hosts in O(1) via buildCentreonCacheIndex and autoMatchHostIndexed', () => {
    const autoMatchCfg: CentreonConfig['autoMatch'] = {
      enabled: true,
      sourceFields: ['fqdn', 'name', 'ip_address'],
      targetFields: ['name', 'alias', 'address'],
      caseInsensitive: true,
      stripFqdnDomain: true,
    };
    const cacheRows = [
      {
        id: 'c1',
        hostId: 10,
        hostName: 'APP-PROD-01',
        hostAlias: 'Primary App Node',
        hostAddress: '10.20.30.40',
        hostStatus: 'OK',
        inDowntime: false,
        acknowledged: false,
        output: 'OK',
        servicesJson: [],
        deepLink: null,
        lastSyncedAt: new Date(),
      },
      {
        id: 'c2',
        hostId: 20,
        hostName: 'db-srv-02',
        hostAlias: 'db-alias-02',
        hostAddress: '10.20.30.50',
        hostStatus: 'WARNING',
        inDowntime: false,
        acknowledged: false,
        output: 'WARN',
        servicesJson: [],
        deepLink: null,
        lastSyncedAt: new Date(),
      },
    ];
    const index = buildCentreonCacheIndex(cacheRows, autoMatchCfg);
    expect(
      autoMatchHostIndexed(
        { name: 'unrelated', fqdn: 'app-prod-01.corp.example', ipAddress: null },
        index,
        autoMatchCfg,
      )?.hostId,
    ).toBe(10);
    expect(
      autoMatchHostIndexed(
        { name: 'DB-ALIAS-02', fqdn: null, ipAddress: null },
        index,
        autoMatchCfg,
      )?.hostId,
    ).toBe(20);
    expect(
      autoMatchHostIndexed(
        { name: 'unknown', fqdn: null, ipAddress: '10.20.30.50' },
        index,
        autoMatchCfg,
      )?.hostId,
    ).toBe(20);
    expect(
      autoMatchHostIndexed(
        { name: 'missing', fqdn: 'missing.corp.example', ipAddress: '10.0.0.1' },
        index,
        autoMatchCfg,
      ),
    ).toBeNull();
  });

  it('respects configurable syncConcurrency in LiveCentreonConnector', async () => {
    const config: CentreonConfig = {
      diagramMonitoring: DEFAULT_DIAGRAM_MONITORING_RULES,
      baseUrl: 'https://centreon.example.com',
      apiVersion: 'latest',
      authMode: 'api_token',
      username: '',
      verifyTls: true,
      customCaCertPem: '',
      deepLinkTemplate: '',
      autoMatch: {
        enabled: true,
        sourceFields: ['name', 'fqdn', 'ip_address'],
        targetFields: ['name', 'alias', 'address'],
        caseInsensitive: true,
        stripFqdnDomain: true,
      },
      downtimeSuppressesCritical: false,
      autoSyncEnabled: true,
      pollingIntervalSeconds: 300,
      syncConcurrency: 2,
    };
    const connector = new LiveCentreonConnector(config, { password: null, apiToken: 'tok-test' });
    const requestedPages: number[] = [];

    (connector as unknown as { request: (path: string) => Promise<unknown> }).request = async (
      path: string,
    ) => {
      const url = new URL(`https://centreon.example.com${path}`);
      const pageNum = Number(url.searchParams.get('page') ?? '1');
      requestedPages.push(pageNum);
      if (pageNum <= 2) {
        return {
          meta: { page: pageNum, limit: 1000, total: 1000, is_approximate: true },
          result: Array.from({ length: 1000 }, (_, i) => ({
            id: pageNum * 10000 + i,
            type: 'host' as const,
            name: `h-${pageNum}-${i}`,
            status: { name: 'UP' },
          })),
        };
      }
      return {
        meta: { page: pageNum, limit: 1000, total: 1000, is_approximate: true },
        result:
          pageNum === 3 ? [{ id: 30001, type: 'host', name: 'h-end', status: { name: 'UP' } }] : [],
      };
    };

    const hosts = await connector.fetchAllHostsWithServices();
    expect(hosts.length).toBe(2001);
    // Page 1, then wave of size 2 => [2, 3]
    expect(requestedPages).toEqual([1, 2, 3]);
  });

  it('validates DowntimeExecuteRequestSchema with standalone manual Centreon hosts', () => {
    const base = {
      mode: 'chg' as const,
      chgNumber: 'CHG0012345',
      startTime: '2026-12-23T01:00:00.000Z',
      endTime: '2026-12-23T03:00:00.000Z',
      comment: 'Kernel patching',
    };
    expect(
      DowntimeExecuteRequestSchema.safeParse({
        ...base,
        environmentId: null,
        selectedNodeKeys: [],
        extraHostIds: [42, 99],
      }).success,
    ).toBe(true);
    expect(
      DowntimeExecuteRequestSchema.safeParse({
        ...base,
        environmentId: null,
        selectedNodeKeys: [],
        extraHostIds: [],
      }).success,
    ).toBe(false);
    expect(
      DowntimeExecuteRequestSchema.safeParse({
        ...base,
        environmentId: '11111111-1111-4111-8111-111111111111',
        selectedNodeKeys: ['ci-node-1'],
        extraHostIds: [],
      }).success,
    ).toBe(true);
  });

  it('maps Centreon 26.10 is_in_downtime and is_acknowledged flags on hosts and services', () => {
    const snapshots = mapCentreonResourcesToSnapshots(
      [
        {
          id: 77,
          type: 'host',
          name: 'app-maint-01',
          status: { name: 'DOWN' },
          is_in_downtime: true,
          is_acknowledged: false,
        },
        {
          id: 7701,
          type: 'service',
          name: 'HTTP',
          parent: { id: 77, name: 'app-maint-01' },
          status: { name: 'CRITICAL' },
          is_in_downtime: false,
          is_acknowledged: true,
        },
      ],
      {
        baseUrl: 'https://centreon.example.com',
        apiVersion: 'latest',
        deepLinkTemplate: '',
      },
    );

    expect(snapshots[0]?.inDowntime).toBe(true);
    expect(snapshots[0]?.acknowledged).toBe(false);
    expect(snapshots[0]?.services[0]?.inDowntime).toBe(false);
    expect(snapshots[0]?.services[0]?.acknowledged).toBe(true);
  });

  it('masks secrets with 3-char prefix and recognizes masked placeholders on save', () => {
    expect(formatMaskedSecretPreview('s3cr3tToken99')).toBe('s3c•••••');
    expect(formatMaskedSecretPreview('abc')).toBe('••••••••');
    expect(formatMaskedSecretPreview('')).toBeNull();
    expect(isMaskedOrEmpty('s3c•••••')).toBe(true);
    expect(isMaskedOrEmpty('••••••••')).toBe(true);
    expect(isMaskedOrEmpty('')).toBe(true);
    expect(isMaskedOrEmpty('newRealSecret')).toBe(false);
  });

  it('detects retired ServiceNow CI operational statuses', () => {
    expect(isRetiredOperationalStatus('Retired')).toBe(true);
    expect(isRetiredOperationalStatus(' retired ')).toBe(true);
    expect(isRetiredOperationalStatus('Operational', '6')).toBe(true);
    expect(isRetiredOperationalStatus('Operational', '1')).toBe(false);
    expect(isRetiredOperationalStatus(null, null)).toBe(false);
  });

  it('validates branding presets, snapshot defaults, and safe logo data URLs', () => {
    expect(UI_BRANDING_PRESETS.some((p) => p.id === 'emerald-court')).toBe(true);
    const branding = UiBrandingConfigSchema.parse({});
    expect(branding.preset).toBe('indigo-modern');
    expect(branding.appTitle).toBe('Snow-BAM');
    const snap = DbSnapshotConfigSchema.parse({});
    expect(snap.maxSnapshots).toBe(7);
    expect(snap.intervalHours).toBe(24);

    const safeSvg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>').toString('base64')}`;
    expect(validateLogoDataUrl(safeSvg)).toBe(safeSvg);
    const evilSvg = `data:image/svg+xml;base64,${Buffer.from('<svg><script>alert(1)</script></svg>').toString('base64')}`;
    expect(() => validateLogoDataUrl(evilSvg)).toThrow();
    expect(() => validateLogoDataUrl('https://evil.example.com/logo.png')).toThrow();
  });

  it('resolves default and custom CMDB schema classification and class filters', () => {
    const defaultCfg = ServiceNowConfigSchema.parse({});
    const schema = resolveEffectiveCmdbSchema(defaultCfg);
    expect(schema.classes.length).toBe(13);
    expect(schema.classes.every((c) => c.matchMode === 'exact')).toBe(true);
    expect(schema.classes.find((c) => c.id === 'vpn')?.label).toBe('VPN');
    expect(schema.classes.find((c) => c.id === 'db_instance')).toBeUndefined();
    expect(schema.classes.find((c) => c.id === 'cloud_subclass')).toBeUndefined();
    const workstation = schema.classes.find((c) => c.id === 'workstation');
    expect(workstation?.enabled).toBe(false);
    expect(workstation?.showOnDiagram).toBe(false);
    expect(schema.maxTraversalDepth).toBe(5);
    expect(schema.haPoolRule).toBeUndefined();
    expect(schema.relations.length).toBe(7);
    expect(schema.relations.find((r) => r.id === 'service-to-lb-service')).toBeUndefined();
    expect(schema.relations.find((r) => r.id === 'lb-service-to-pool-uses')).toBeUndefined();
    expect(schema.relations.find((r) => r.id === 'lb-service-to-lb-runs')).toBeUndefined();
    expect(schema.relations.find((r) => r.id === 'lb-service-to-lb-hosted')).toBeUndefined();
    expect(schema.relations.find((r) => r.id === 'lb-service-to-pool-depends')?.label).toBe(
      'LB Service → LB Pool',
    );
    const appToSvc = schema.relations.find((r) => r.id === 'app-to-service');
    expect(appToSvc?.label).toBe('Business App → Business Service (Environment)');
    const lbPoolToRes = schema.relations.find((r) => r.id === 'lb-pool-to-server');
    expect(lbPoolToRes?.label).toBe('LB Pool → Component');
    expect(lbPoolToRes?.toClasses).toEqual([
      'cmdb_ci_server',
      'cmdb_ci_cmp_resource',
      'cmdb_ci_lb_service',
    ]);

    const svcToInfra = schema.relations.find((r) => r.id === 'service-to-infra');
    expect(svcToInfra?.label).toBe('Business Service (Environment) → Component');
    expect(svcToInfra?.fromClasses).toEqual(['cmdb_ci_service']);
    expect(svcToInfra?.toClasses).toEqual([
      'cmdb_ci_netgear',
      'cmdb_ci_lb_service',
      'cmdb_ci_cmp_resource',
      'cmdb_ci_server',
    ]);
    const dbToSrv = schema.relations.find((r) => r.id === 'db-to-server');
    expect(dbToSrv?.label).toBe('Database server → Database');
    expect(dbToSrv?.fromClasses).toEqual(['cmdb_ci_server', 'cmdb_ci_cmp_resource']);
    expect(dbToSrv?.toClasses).toEqual(['cmdb_ci_database']);
    const stackToSw = schema.relations.find((r) => r.id === 'stack-to-switch');
    expect(stackToSw?.fromClasses).toEqual(['cmdb_ci_netgear']);
    expect(stackToSw?.toClasses).toEqual(['cmdb_ci_netgear']);

    expect(classifyCmdbItem('cmdb_ci', 'VPN-S2S', schema)).toEqual({
      kind: 'vpn',
      showOnDiagram: true,
    });
    expect(
      classifyCmdbItem('cmdb_ci_netgear', 'Hardware', schema, 'Wireless Access Point'),
    ).toEqual({ kind: 'network_device', showOnDiagram: false });
    expect(classifyCmdbItem('cmdb_ci_server', null, schema)).toEqual({
      kind: 'server',
      showOnDiagram: true,
    });
    // Subclass does NOT match under default exact mode until explicitly added
    expect(classifyCmdbItem('cmdb_ci_linux_server', null, schema)).toEqual({
      kind: 'generic_ci',
      showOnDiagram: true,
    });
    expect(classifyCmdbItem('u_cmdb_ci_data_interface', null, schema)).toEqual({
      kind: 'data_interface',
      showOnDiagram: false,
    });
    expect(classifyCmdbItem('cmdb_ci_lb_service', null, schema)).toEqual({
      kind: 'load_balancer',
      showOnDiagram: true,
    });
    expect(classifyCmdbItem('cmdb_ci_lb_pool', null, schema)).toEqual({
      kind: 'ha_pool',
      showOnDiagram: true,
    });
    expect(inferIconKey({ sysClassName: 'cmdb_ci_lb_service', name: 'lb-vip-01' })).toBe(
      'network-generic',
    );
    expect(
      inferIconKey({ sysClassName: 'cmdb_ci_lb_service', manufacturer: 'F5', name: 'f5-vip-01' }),
    ).toBe('f5-bigip');
    expect(classifyCmdbItem('cmdb_ci_cmp_resource', null, schema)).toEqual({
      kind: 'cloud_resource',
      showOnDiagram: true,
    });
    expect(classifyCmdbItem('cmdb_ci_cloud_resource', null, schema)).toEqual({
      kind: 'generic_ci',
      showOnDiagram: true,
    });
    expect(classifyCmdbItem('cmdb_ci_netgear', 'Hardware', schema, 'Switch')).toEqual({
      kind: 'network_device',
      showOnDiagram: true,
    });
    expect(
      extractDeviceType({
        device_type: { display_value: 'Wireless Access Point', value: 'wireless_access_point' },
      }),
    ).toBe('Wireless Access Point');
    expect(extractDeviceType({ device_type: 'Firewall' })).toBe('Firewall');

    const apFilterSchema = resolveEffectiveCmdbSchema(
      ServiceNowConfigSchema.parse({
        cmdbSchema: {
          maxTraversalDepth: 2,
          classes: [
            {
              id: 'hide-ap',
              sysClassName: 'cmdb_ci_netgear',
              label: 'Wireless APs',
              kind: 'network_device',
              matchMode: 'exact',
              categoryFilter: ['Wireless Access Point'],
              showOnDiagram: false,
              enabled: true,
            },
            {
              id: 'netgear',
              sysClassName: 'cmdb_ci_netgear',
              label: 'Network Gear',
              kind: 'network_device',
              matchMode: 'contains',
              categoryFilter: [],
              showOnDiagram: true,
              enabled: true,
            },
          ],
          relations: [],
        },
      }),
    );
    expect(
      classifyCmdbItem('cmdb_ci_netgear', 'Hardware', apFilterSchema, 'Wireless Access Point'),
    ).toEqual({ kind: 'network_device', showOnDiagram: false });
    expect(classifyCmdbItem('cmdb_ci_netgear', 'Hardware', apFilterSchema, 'Switch')).toEqual({
      kind: 'network_device',
      showOnDiagram: true,
    });

    const customCfg = ServiceNowConfigSchema.parse({
      cmdbSchema: {
        maxTraversalDepth: 3,
        classes: [
          {
            id: 'custom-appliance',
            sysClassName: 'u_cmdb_ci_edge_gw',
            label: 'Edge Gateway',
            kind: 'network_device',
            matchMode: 'exact',
            categoryFilter: [],
            showOnDiagram: false,
            enabled: true,
          },
        ],
        relations: [],
      },
    });
    const customSchema = resolveEffectiveCmdbSchema(customCfg);
    expect(classifyCmdbItem('u_cmdb_ci_edge_gw', null, customSchema)).toEqual({
      kind: 'network_device',
      showOnDiagram: false,
    });
    expect(
      matchesClassFilterList({ sysClassName: 'cmdb_ci_server', kind: 'server' }, [
        'cmdb_ci_server',
      ]),
    ).toBe(true);
    // Exact matching prevents cmdb_ci_service from cross-matching cmdb_ci_lb_service
    expect(
      matchesClassFilterList({ sysClassName: 'cmdb_ci_lb_service', kind: 'network_device' }, [
        'cmdb_ci_service',
      ]),
    ).toBe(false);
    expect(
      matchesClassFilterList({ sysClassName: 'cmdb_ci_win_server', kind: 'server' }, [
        'cmdb_ci_server',
      ]),
    ).toBe(false);
    expect(
      matchesClassFilterList({ sysClassName: 'cmdb_ci_win_server', kind: 'server' }, ['database']),
    ).toBe(false);
    expect(matchesClassFilterList({ sysClassName: 'cmdb_ci_win_server', kind: 'server' }, [])).toBe(
      true,
    );

    const syncedCfg = syncLegacyTablesFromSchema(
      ServiceNowConfigSchema.parse({
        tables: {
          businessApp: 'old_app',
          businessService: 'old_svc',
          genericCi: 'old_ci',
          relationships: 'u_custom_rel_ci',
          changeRequest: 'u_custom_chg',
        },
        cmdbSchema: {
          maxTraversalDepth: 3,
          classes: [
            {
              id: 'vpn',
              sysClassName: 'cmdb_ci_vpn_scoped',
              label: 'Scoped VPN',
              kind: 'vpn',
              matchMode: 'exact',
              categoryFilter: ['VPN-S2S'],
              showOnDiagram: true,
              enabled: true,
            },
            {
              id: 'ap',
              sysClassName: 'cmdb_ci_ap_only',
              label: 'Scoped AP',
              kind: 'network_device',
              matchMode: 'exact',
              categoryFilter: ['Wireless Access Point'],
              showOnDiagram: false,
              enabled: true,
            },
            {
              id: 'netgear',
              sysClassName: 'u_netgear_custom',
              label: 'Network Gear',
              kind: 'network_device',
              matchMode: 'exact',
              categoryFilter: [],
              showOnDiagram: true,
              enabled: true,
            },
            {
              id: 'ba',
              sysClassName: 'u_business_app_custom',
              label: 'Business App',
              kind: 'business_app',
              matchMode: 'exact',
              categoryFilter: [],
              showOnDiagram: true,
              enabled: true,
            },
            {
              id: 'bs',
              sysClassName: 'u_business_service_custom',
              label: 'Business Service',
              kind: 'business_service',
              matchMode: 'exact',
              categoryFilter: [],
              showOnDiagram: true,
              enabled: true,
            },
            {
              id: 'gen',
              sysClassName: 'u_generic_ci_custom',
              label: 'Generic CI',
              kind: 'generic_ci',
              matchMode: 'exact',
              categoryFilter: [],
              showOnDiagram: true,
              enabled: true,
            },
          ],
          relations: [],
        },
      }),
    );
    expect(syncedCfg.tables.businessApp).toBe('u_business_app_custom');
    expect(syncedCfg.tables.businessService).toBe('u_business_service_custom');
    expect(syncedCfg.tables.genericCi).toBe('u_generic_ci_custom');
    // Prefers unscoped class rule over category-scoped rule
    expect(syncedCfg.tables.networkDevice).toBe('u_netgear_custom');
    expect(syncedCfg.tables.relationships).toBe('u_custom_rel_ci');
    expect(syncedCfg.tables.changeRequest).toBe('u_custom_chg');
  });

  it('normalizes and deduplicates multi-value Managed By Group filters case-insensitively', () => {
    expect(
      normalizeManagedByGroupFilters(
        ['  Cloud-Ops  ', 'cloud-ops', 'Network Team', '', '   ', 'NETWORK TEAM'],
        'Legacy Group',
      ),
    ).toEqual(['Cloud-Ops', 'Network Team', 'Legacy Group']);
    expect(normalizeManagedByGroupFilters([], '  Core Apps  ')).toEqual(['Core Apps']);
    expect(normalizeManagedByGroupFilters(undefined, null)).toEqual([]);
  });

  it('supports notifyStakeholders toggle on DowntimeExecuteRequestSchema', () => {
    const base = {
      mode: 'chg' as const,
      chgNumber: 'CHG0012345',
      startTime: '2026-12-23T01:00:00.000Z',
      endTime: '2026-12-23T03:00:00.000Z',
      comment: 'Stakeholder test',
      environmentId: '11111111-1111-4111-8111-111111111111',
      selectedNodeKeys: ['node-1'],
      extraHostIds: [],
    };
    expect(
      DowntimeExecuteRequestSchema.safeParse({ ...base, notifyStakeholders: false }).success,
    ).toBe(true);
    expect(
      DowntimeExecuteRequestSchema.safeParse({ ...base, notifyStakeholders: true }).success,
    ).toBe(true);
  });

  it('resolves stakeholders emails cleanly in MockSnowConnector', async () => {
    const snow = new MockSnowConnector();
    const res = await snow.resolveBusinessServiceStakeholders('non-existent', 'stakeholders');
    expect(res).toEqual([]);
  });

  it('parses gzipped JSON buffers, plain UTF-8 buffers, and object backup payloads', async () => {
    const sample = { format: 'snow-bam-backup', version: 1, tables: { users: [] } };
    const jsonBuf = Buffer.from(JSON.stringify(sample), 'utf8');
    const gzBuf = zlib.gzipSync(jsonBuf);

    expect(gzBuf[0]).toBe(0x1f);
    expect(gzBuf[1]).toBe(0x8b);
    expect(await parseDatabaseBackupInput(gzBuf)).toEqual(sample);
    expect(await parseDatabaseBackupInput(jsonBuf)).toEqual(sample);
    expect(await parseDatabaseBackupInput(sample)).toEqual(sample);
  });

  it('resolves environment used_for and enriches cmdb_ci_service records in LiveSnowConnector', async () => {
    expect(
      resolveEnvUsedFor({
        kind: 'business_service',
        environmentName: 'FallbackEnv',
        attributes: { used_for: { display_value: 'Production', value: 'Production' } },
      }),
    ).toBe('Production');
    expect(
      resolveEnvUsedFor({
        kind: 'business_service',
        environmentName: 'Staging',
        attributes: {},
      }),
    ).toBe('Staging');
    expect(
      resolveEnvUsedFor({
        kind: 'business_app',
        environmentName: 'Production',
        attributes: { used_for: 'Production' },
      }),
    ).toBeNull();

    const snowCfg = ServiceNowConfigSchema.parse({
      instanceUrl: 'https://snow.example.com',
      authMode: 'basic',
      username: 'svc_test',
    });
    const connector = new LiveSnowConnector(snowCfg, { password: 'secret', clientSecret: null });
    const queriedTables: Array<{ table: string; fields: string }> = [];
    (
      connector as unknown as {
        tableGetAll: (table: string, params: Record<string, string>) => Promise<unknown[]>;
      }
    ).tableGetAll = async (table, params) => {
      queriedTables.push({ table, fields: params.sysparm_fields ?? '' });
      if (table === 'cmdb_ci_service') {
        return [
          {
            sys_id: 'bs-001',
            used_for: { display_value: 'Production', value: 'Production' },
            environment: { display_value: 'Prod EU', value: 'prod_eu' },
          },
        ];
      }
      return [];
    };

    const enriched = await (
      connector as unknown as {
        enrichBusinessServiceItems: (items: unknown[]) => Promise<
          Array<{
            sysId: string;
            environmentName: string | null;
            attributes: Record<string, unknown>;
          }>
        >;
      }
    ).enrichBusinessServiceItems([
      {
        sysId: 'bs-001',
        sysClassName: 'cmdb_ci_service',
        kind: 'business_service',
        name: 'Orders Prod',
        fqdn: null,
        ipAddress: null,
        category: null,
        manufacturer: null,
        os: null,
        itDomain: null,
        businessCriticality: null,
        operationalStatus: 'Operational',
        ownedBy: null,
        ownedByEmail: null,
        managedByGroup: null,
        supportGroup: null,
        description: null,
        environmentName: null,
        snowDeepLink: null,
        attributes: {},
      },
      {
        sysId: 'srv-001',
        sysClassName: 'cmdb_ci_server',
        kind: 'server',
        name: 'web-01',
        fqdn: null,
        ipAddress: null,
        category: null,
        manufacturer: null,
        os: null,
        itDomain: null,
        businessCriticality: null,
        operationalStatus: 'Operational',
        ownedBy: null,
        ownedByEmail: null,
        managedByGroup: null,
        supportGroup: null,
        description: null,
        environmentName: null,
        snowDeepLink: null,
        attributes: {},
      },
    ]);

    expect(queriedTables).toEqual([
      { table: 'cmdb_ci_service', fields: 'sys_id,used_for,environment' },
    ]);
    expect(enriched[0]?.environmentName).toBe('Production');
    expect(enriched[0]?.attributes.used_for).toEqual({
      display_value: 'Production',
      value: 'Production',
    });
    expect(enriched[1]?.environmentName).toBeNull();
  });

  it('reads the class of the CI referenced by load_balancer without adding the owner to the graph', async () => {
    const netOwner = 'a'.repeat(32);
    const cloudOwner = 'b'.repeat(32);
    const http = vi
      .spyOn(SnowHttpClient.prototype, 'tableGet')
      .mockImplementation(async (table, params) => {
        if (table === 'cmdb_ci_lb_service') {
          return [
            {
              sys_id: 'net-rule',
              load_balancer: { value: netOwner },
              'load_balancer.sys_class_name': { value: 'cmdb_ci_netgear' },
            },
            { sys_id: 'cloud-rule', load_balancer: { value: cloudOwner } },
          ];
        }
        if (params.sysparm_fields === 'sys_id,sys_class_name') {
          expect(params.sysparm_query).toBe(`sys_idIN${cloudOwner}`);
          return [{ sys_id: cloudOwner, sys_class_name: { value: 'cmdb_ci_cmp_resource' } }];
        }
        return [
          { sys_id: 'net-rule', sys_class_name: 'cmdb_ci_lb_service', name: 'example-vs' },
          { sys_id: 'cloud-rule', sys_class_name: 'cmdb_ci_lb_service', name: 'device/rule' },
        ];
      });
    try {
      const snow = new LiveSnowConnector(
        ServiceNowConfigSchema.parse({ instanceUrl: 'https://snow.example.com' }),
        { password: null, clientSecret: null },
      );
      expect(await snow.searchCIs('rule')).toMatchObject([
        {
          sysId: 'net-rule',
          attributes: {
            load_balancer: netOwner,
            'load_balancer.sys_class_name': 'cmdb_ci_netgear',
          },
        },
        {
          sysId: 'cloud-rule',
          attributes: {
            load_balancer: cloudOwner,
            'load_balancer.sys_class_name': 'cmdb_ci_cmp_resource',
          },
        },
      ]);
    } finally {
      http.mockRestore();
    }
  });

  it('fetches and maps it_application_owner in LiveSnowConnector.listBusinessApps and parses CatalogFiltersSchema', async () => {
    const snowCfg = ServiceNowConfigSchema.parse({
      instanceUrl: 'https://snow.example.com',
      authMode: 'basic',
      username: 'svc_test',
    });
    const connector = new LiveSnowConnector(snowCfg, { password: 'secret', clientSecret: null });
    let capturedFields = '';
    (
      connector as unknown as {
        tableGetAll: (table: string, params: Record<string, string>) => Promise<unknown[]>;
      }
    ).tableGetAll = async (_table, params) => {
      capturedFields = params.sysparm_fields ?? '';
      return [
        {
          sys_id: 'ba-001',
          sys_class_name: 'cmdb_ci_business_app',
          name: 'Orders App',
          operational_status: { display_value: 'Operational', value: '1' },
          it_application_owner: { display_value: 'Alice Martin', value: 'u1' },
          managed_by_group: { display_value: 'Platform Ops', value: 'g1' },
        },
      ];
    };

    const apps = await connector.listBusinessApps();
    expect(capturedFields).toContain('it_application_owner');
    expect(apps[0]?.itApplicationOwner).toBe('Alice Martin');
    expect(apps[0]?.managedByGroup).toBe('Platform Ops');

    const parsed = CatalogFiltersSchema.parse({
      usedFor: ['Production', 'Staging'],
      managedByGroup: 'Platform Ops',
      itApplicationOwner: ['Alice Martin'],
    });
    expect(parsed.usedFor).toEqual(['Production', 'Staging']);
    expect(parsed.managedByGroup).toEqual(['Platform Ops']);
    expect(parsed.itApplicationOwner).toEqual(['Alice Martin']);
  });
});
