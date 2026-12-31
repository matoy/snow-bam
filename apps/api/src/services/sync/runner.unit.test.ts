import { beforeEach, describe, expect, it, vi } from 'vitest';

const tryAcquireMock = vi.fn();
const selectLimitMock = vi.fn();
const insertReturningMock = vi.fn();

vi.mock('../../db/advisory-lock.js', () => ({
  ADVISORY_LOCKS: { fullSync: 738492015 },
  tryAcquireAdvisoryLock: (...args: unknown[]) => tryAcquireMock(...args),
}));

vi.mock('../../db/client.js', () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({ limit: () => selectLimitMock() }),
          limit: () => selectLimitMock(),
        }),
      }),
    }),
    insert: () => ({
      values: () => ({
        returning: () => insertReturningMock(),
      }),
    }),
  }),
}));

vi.mock('../../connectors/factory.js', () => ({
  getSnowConnector: vi.fn(),
  getCentreonConnector: vi.fn(),
}));
vi.mock('../settings.service.js', () => ({ getConnectorMode: vi.fn().mockResolvedValue('mock') }));
vi.mock('../diagram.service.js', () => ({ invalidateHealthSummaryCache: vi.fn() }));
vi.mock('./persistence.js', () => ({
  pruneRetiredCmdbItems: vi.fn(),
  seedMockDemoTopology: vi.fn(),
  touchEnvironmentDiagramsBySysIds: vi.fn(),
  upsertCentreonSnapshots: vi.fn(),
  upsertCmdbItem: vi.fn(),
  upsertCmdbItemsBatch: vi.fn(),
  upsertCmdbRelations: vi.fn(),
}));

const { startFullManualSync } = await import('./runner.js');

describe('startFullManualSync advisory lock concurrency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns alreadyRunning=true when advisory lock is held by another sync', async () => {
    tryAcquireMock.mockResolvedValue(null);
    selectLimitMock.mockResolvedValue([{ id: 'active-run-1', status: 'running' }]);

    const res = await startFullManualSync();
    expect(res).toEqual({
      runId: 'active-run-1',
      run: { id: 'active-run-1', status: 'running' },
      alreadyRunning: true,
    });
    expect(insertReturningMock).not.toHaveBeenCalled();
  });

  it('releases the advisory lock if creating the run record fails', async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    tryAcquireMock.mockResolvedValue(release);
    selectLimitMock.mockResolvedValue([]);
    insertReturningMock.mockRejectedValue(new Error('insert failed'));

    await expect(startFullManualSync()).rejects.toThrow('insert failed');
    expect(release).toHaveBeenCalledTimes(1);
  });
});
