import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CentreonConfigSchema, type CentreonConfig } from '@snow-bam/shared';

const requestWithTlsMock = vi.fn();

vi.mock('../../security/http-client.js', () => ({
  formatHttpError: (err: unknown) => (err instanceof Error ? err.message : String(err)),
  requestWithTls: (...args: unknown[]) => requestWithTlsMock(...args),
}));

import { LiveCentreonConnector } from './live.js';

function makeConfig(overrides: Partial<CentreonConfig> = {}): CentreonConfig {
  return CentreonConfigSchema.parse({
    baseUrl: 'https://centreon.example.com',
    apiVersion: 'v26.10',
    authMode: 'api_token',
    username: '',
    pollingIntervalSeconds: 60,
    syncConcurrency: 2,
    autoSyncEnabled: true,
    verifyTls: true,
    customCaCertPem: '',
    deepLinkTemplate: '',
    autoMatch: {
      enabled: true,
      sourceFields: ['fqdn', 'name'],
      targetFields: ['name', 'alias'],
      caseInsensitive: true,
      stripFqdnDomain: true,
    },
    downtimeSuppressesCritical: false,
    ...overrides,
  });
}

function mockRes(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

const sampleHost = (id: number, name: string) => ({
  id,
  type: 'host' as const,
  name,
  alias: name,
  fqdn: `${name}.corp.local`,
  status: { code: 0, name: 'OK', severity_code: 5 },
  in_downtime: false,
  acknowledged: false,
});

describe('LiveCentreonConnector', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects invalid baseUrl and missing api_token', async () => {
    expect(
      () =>
        new LiveCentreonConnector(makeConfig({ baseUrl: 'javascript:bad' }), {
          password: null,
          apiToken: 't',
        }),
    ).toThrow(/Invalid or missing Centreon base URL/i);

    const conn = new LiveCentreonConnector(makeConfig(), { password: null, apiToken: null });
    const res = await conn.testConnection();
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/API token/i);
  });

  it('logs in with credentials, caches token, retries once on 401, and handles login failures', async () => {
    const conn = new LiveCentreonConnector(
      makeConfig({ authMode: 'credentials', username: 'admin' }),
      { password: 'pw', apiToken: null },
    );

    requestWithTlsMock
      .mockResolvedValueOnce(mockRes(200, { security: { token: 't1' } }))
      .mockResolvedValueOnce(mockRes(401, 'expired'))
      .mockResolvedValueOnce(mockRes(200, { security: { token: 't2' } }))
      .mockResolvedValueOnce(
        mockRes(200, { result: [sampleHost(1, 'web-01')], meta: { total: 1 } }),
      );

    const testRes = await conn.testConnection();
    expect(testRes.ok).toBe(true);
    expect(testRes.hostCount).toBe(1);
    expect(requestWithTlsMock).toHaveBeenCalledTimes(4);

    const missingTokConn = new LiveCentreonConnector(
      makeConfig({ authMode: 'credentials', username: 'admin' }),
      { password: 'pw', apiToken: null },
    );
    requestWithTlsMock.mockResolvedValueOnce(mockRes(200, { security: {} }));
    expect((await missingTokConn.testConnection()).ok).toBe(false);

    const failLoginConn = new LiveCentreonConnector(
      makeConfig({ authMode: 'credentials', username: 'admin' }),
      { password: 'bad', apiToken: null },
    );
    requestWithTlsMock.mockResolvedValueOnce(mockRes(401, 'bad creds'));
    expect((await failLoginConn.testConnection()).ok).toBe(false);
  });

  it('handles approximate host counts fallback in testConnection', async () => {
    const conn = new LiveCentreonConnector(makeConfig(), { password: null, apiToken: 'tok' });
    requestWithTlsMock
      .mockResolvedValueOnce(
        mockRes(200, { result: [sampleHost(1, 'h1')], meta: { total: 100, is_approximate: true } }),
      )
      .mockResolvedValueOnce(mockRes(200, { meta: { total: 42 } }));
    const res = await conn.testConnection();
    expect(res).toEqual({
      ok: true,
      message: 'Connected to Centreon 26.10 REST API v2',
      hostCount: 42,
    });
  });

  it('fetches hosts across multiple concurrent waves with progress reporting', async () => {
    const conn = new LiveCentreonConnector(makeConfig({ syncConcurrency: 2 }), {
      password: null,
      apiToken: 'tok',
    });
    const page1Rows = Array.from({ length: 1000 }, (_, i) => sampleHost(i + 1, `h-${i + 1}`));
    const page2Rows = [sampleHost(1001, 'h-1001')];
    requestWithTlsMock
      .mockResolvedValueOnce(
        mockRes(200, { result: page1Rows, meta: { total: 1001, limit: 1000, page: 1 } }),
      )
      .mockResolvedValueOnce(
        mockRes(200, { result: page2Rows, meta: { total: 1001, limit: 1000, page: 2 } }),
      );

    const progressEvents: number[] = [];
    const hosts = await conn.fetchAllHostsWithServices((p) => {
      progressEvents.push(p.page);
    });
    expect(hosts).toHaveLength(1001);
    expect(progressEvents).toEqual([1, 2]);
  });

  it('fetches hosts by IDs, searches hosts, and builds deep links', async () => {
    const conn = new LiveCentreonConnector(makeConfig(), { password: null, apiToken: 'tok' });
    expect(await conn.fetchHostsByIds([])).toEqual([]);
    expect(conn.buildDeepLink('web-01', 10)).toContain('web-01');

    requestWithTlsMock.mockResolvedValueOnce(
      mockRes(200, {
        result: [
          sampleHost(10, 'web-01'),
          sampleHost(99, 'unrelated'),
          {
            id: 201,
            type: 'service',
            name: 'HTTP',
            parent: { id: 10, name: 'web-01' },
            status: { code: 0, name: 'OK', severity_code: 5 },
          },
        ],
        meta: { total: 3, limit: 500, page: 1 },
      }),
    );
    const byIds = await conn.fetchHostsByIds([10]);
    expect(byIds).toHaveLength(1);
    expect(byIds[0]?.hostId).toBe(10);

    requestWithTlsMock.mockResolvedValueOnce(mockRes(200, { result: [sampleHost(10, 'web-01')] }));
    const searched = await conn.searchHosts('web', 5);
    expect(searched).toHaveLength(1);
  });

  it('schedules downtimes for both host and service targets and surfaces API errors', async () => {
    const conn = new LiveCentreonConnector(makeConfig(), { password: null, apiToken: 'tok' });
    requestWithTlsMock
      .mockResolvedValueOnce(mockRes(204, ''))
      .mockResolvedValueOnce(mockRes(204, ''));

    const res = await conn.scheduleDowntime({
      startTime: '2026-12-25T10:00:00.000Z',
      endTime: '2026-12-25T12:00:00.000Z',
      comment: 'CHG001',
      withServices: true,
      resources: [
        { type: 'host', id: 10 },
        { type: 'service', id: 201, parentHostId: 10 },
      ],
    });
    expect(res).toEqual({ ok: true, appliedCount: 2 });
    expect(requestWithTlsMock).toHaveBeenCalledTimes(2);

    requestWithTlsMock.mockResolvedValueOnce(mockRes(500, 'Internal error'));
    await expect(
      conn.scheduleDowntime({
        startTime: '2026-12-25T10:00:00.000Z',
        endTime: '2026-12-25T12:00:00.000Z',
        comment: 'fail',
        withServices: false,
        resources: [{ type: 'host', id: 10 }],
      }),
    ).rejects.toThrow(/HTTP 500/);
  });
});
