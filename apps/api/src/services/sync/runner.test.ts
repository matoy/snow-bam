import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import * as factory from '../../connectors/factory.js';
import { MockCentreonConnector } from '../../connectors/centreon/mock.js';
import { MockSnowConnector } from '../../connectors/servicenow/mock.js';
import type { SnowConnector } from '../../connectors/servicenow/types.js';
import { getDb } from '../../db/client.js';
import { cmdbSyncRuns } from '../../db/schema.js';
import { startTestApp, stopTestApp } from '../../test/app.js';
import { SYNC_DEDUPE_WINDOW_MS, type SyncProgressDetails } from './progress.js';
import {
  runAutoCentreonSync,
  runAutoServiceNowSync,
  startFullManualSync,
  syncCatalogAndGraphs,
} from './runner.js';

describe.skipIf(!process.env.DATABASE_URL)('sync runner', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await startTestApp();
    await getDb().delete(cmdbSyncRuns);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await getDb().delete(cmdbSyncRuns);
  });

  afterAll(() => stopTestApp(app));

  function useSnow(patch: Partial<SnowConnector>) {
    const connector = Object.assign(new MockSnowConnector(), patch);
    vi.spyOn(factory, 'getSnowConnector').mockResolvedValue(connector);
    return connector;
  }

  function breakCentreon() {
    const connector = new MockCentreonConnector();
    connector.fetchAllHostsWithServices = () => Promise.reject(new Error('Centreon is down'));
    vi.spyOn(factory, 'getCentreonConnector').mockResolvedValue(connector);
  }

  const runsOf = (scope: string) =>
    getDb().select().from(cmdbSyncRuns).where(eq(cmdbSyncRuns.scope, scope));
  const detailsOf = (run: { detailsJson: unknown }) => run.detailsJson as SyncProgressDetails;

  describe('full synchronization', () => {
    it('records what was synchronized', async () => {
      const { run } = await startFullManualSync({ wait: true });
      expect(run).toMatchObject({ status: 'succeeded', errorMessage: null });
      expect(run.finishedAt).not.toBeNull();
      const details = detailsOf(run);
      expect(details).toMatchObject({ phase: 'completed', percent: 100, warnings: [] });
      expect(details.snowAppsDone).toBeGreaterThan(0);
      expect(details.centreonHostsDone).toBe(details.centreonHostsTotal);
      expect(run.itemCount).toBe(details.snowItemsUpserted + details.centreonHostsDone);
    });

    it('keeps the CMDB part when Centreon is unavailable', async () => {
      breakCentreon();
      const { run } = await startFullManualSync({ wait: true });
      expect(run).toMatchObject({ status: 'succeeded', errorMessage: '1 warning(s)' });
      expect(detailsOf(run).warnings).toEqual(['Centreon sync warning: Centreon is down']);
      expect(run.itemCount).toBeGreaterThan(0);
    });

    it('fails with the reason when ServiceNow is unavailable', async () => {
      useSnow({ fetchFullCatalogGraph: () => Promise.reject(new Error('Snow is down')) });
      const { run } = await startFullManualSync({ wait: true });
      expect(run).toMatchObject({ status: 'failed', errorMessage: 'Snow is down' });
      expect(run.finishedAt).not.toBeNull();
      expect(detailsOf(run).phase).toBe('failed');
    });

    it('joins a run in progress, but not one abandoned by a stopped instance', async () => {
      const [running] = await getDb()
        .insert(cmdbSyncRuns)
        .values({ scope: 'full', status: 'running' })
        .returning();
      expect(await startFullManualSync({ wait: true })).toMatchObject({
        runId: running!.id,
        alreadyRunning: true,
      });

      await getDb()
        .update(cmdbSyncRuns)
        .set({ startedAt: new Date(Date.now() - SYNC_DEDUPE_WINDOW_MS - 1000) })
        .where(eq(cmdbSyncRuns.id, running!.id));
      const next = await startFullManualSync({ wait: true });
      expect(next.alreadyRunning).toBe(false);
      expect(next.runId).not.toBe(running!.id);
    });

    it('continues with the other applications when one of them cannot be read', async () => {
      const connector = useSnow({ fetchFullCatalogGraph: undefined });
      const apps = await connector.listBusinessApps();
      const read = connector.fetchAppGraph.bind(connector);
      connector.fetchAppGraph = (sysId) =>
        sysId === apps[0]!.sysId ? Promise.reject(new Error('Forbidden')) : read(sysId);
      const { run } = await startFullManualSync({ wait: true });
      expect(run.status).toBe('succeeded');
      expect(detailsOf(run)).toMatchObject({
        snowAppsDone: apps.length,
        warnings: [`ServiceNow graph warning (${apps[0]!.name}): Forbidden`],
      });
      expect(detailsOf(run).snowRelationsUpserted).toBeGreaterThan(0);
    });
  });

  describe('scheduled synchronization', () => {
    it('returns the counters stored with the run', async () => {
      const snow = await runAutoServiceNowSync();
      const centreon = await runAutoCentreonSync();
      expect(await runsOf('auto_servicenow')).toMatchObject([
        { status: 'succeeded', itemCount: snow.itemCount },
      ]);
      expect(await runsOf('auto_centreon')).toMatchObject([
        { status: 'succeeded', itemCount: centreon.hostsCount },
      ]);
      expect(centreon.servicesCount).toBeGreaterThan(0);
    });

    it('records the failure and reports it to the scheduler', async () => {
      breakCentreon();
      useSnow({ fetchFullCatalogGraph: () => Promise.reject(new Error('Snow is down')) });
      await expect(runAutoCentreonSync()).rejects.toThrow('Centreon is down');
      await expect(runAutoServiceNowSync()).rejects.toThrow('Snow is down');
      await expect(syncCatalogAndGraphs()).rejects.toThrow('Snow is down');
      for (const [scope, errorMessage] of [
        ['auto_centreon', 'Centreon is down'],
        ['auto_servicenow', 'Snow is down'],
        ['catalog', 'Snow is down'],
      ] as const) {
        expect(await runsOf(scope)).toMatchObject([{ status: 'failed', errorMessage }]);
      }
    });
  });
});
