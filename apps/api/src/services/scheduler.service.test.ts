import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getServiceNowConfigMock = vi.fn();
const getCentreonConfigMock = vi.fn();
const getDbSnapshotConfigMock = vi.fn();
const getConnectorModeMock = vi.fn();
const hasActiveSyncRunMock = vi.fn();
const runAutoServiceNowSyncMock = vi.fn();
const runAutoCentreonSyncMock = vi.fn();
const createDatabaseSnapshotMock = vi.fn();
const pruneExpiredAuthStateMock = vi.fn();

vi.mock('./settings.service.js', () => ({
  getServiceNowConfig: () => getServiceNowConfigMock(),
  getCentreonConfig: () => getCentreonConfigMock(),
  getDbSnapshotConfig: () => getDbSnapshotConfigMock(),
  getConnectorMode: () => getConnectorModeMock(),
}));

vi.mock('./sync.service.js', () => ({
  hasActiveSyncRun: (...args: unknown[]) => hasActiveSyncRunMock(...args),
  runAutoServiceNowSync: () => runAutoServiceNowSyncMock(),
  runAutoCentreonSync: () => runAutoCentreonSyncMock(),
}));

vi.mock('./backup.service.js', () => ({
  createDatabaseSnapshot: (...args: unknown[]) => createDatabaseSnapshotMock(...args),
}));

vi.mock('../security/auth.js', () => ({
  pruneExpiredAuthState: () => pruneExpiredAuthStateMock(),
}));

import {
  getSchedulerStatus,
  rescheduleBackgroundSchedulers,
  startBackgroundSchedulers,
  stopBackgroundSchedulers,
} from './scheduler.service.js';

describe('scheduler.service', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    getConnectorModeMock.mockResolvedValue('mock');
    getServiceNowConfigMock.mockResolvedValue({
      autoSyncEnabled: true,
      catalogSyncIntervalMinutes: 5,
    });
    getCentreonConfigMock.mockResolvedValue({
      autoSyncEnabled: true,
      pollingIntervalSeconds: 15,
    });
    getDbSnapshotConfigMock.mockResolvedValue({
      enabled: true,
      intervalHours: 1,
    });
    hasActiveSyncRunMock.mockResolvedValue(false);
    runAutoServiceNowSyncMock.mockResolvedValue(undefined);
    runAutoCentreonSyncMock.mockResolvedValue(undefined);
    createDatabaseSnapshotMock.mockResolvedValue({});
    pruneExpiredAuthStateMock.mockResolvedValue({ deletedSessions: 1, deletedOidcStates: 2 });
  });

  afterEach(() => {
    stopBackgroundSchedulers();
    vi.useRealTimers();
  });

  it('starts, schedules jobs, executes ticks, and handles auth pruning', async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    await startBackgroundSchedulers(logger);

    let status = getSchedulerStatus();
    expect(status.serviceNow.enabled).toBe(true);
    expect(status.centreon.enabled).toBe(true);
    expect(status.dbSnapshots.enabled).toBe(true);
    expect(status.serviceNow.nextRunAt).toBeTruthy();

    await vi.advanceTimersByTimeAsync(15_000);
    expect(runAutoCentreonSyncMock).toHaveBeenCalledTimes(1);
    status = getSchedulerStatus();
    expect(status.centreon.lastStatus).toBe('succeeded');

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(runAutoServiceNowSyncMock).toHaveBeenCalledTimes(1);
    status = getSchedulerStatus();
    expect(status.serviceNow.lastStatus).toBe('succeeded');

    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(createDatabaseSnapshotMock).toHaveBeenCalledWith({ trigger: 'scheduled' });
    expect(pruneExpiredAuthStateMock).toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalled();
  });

  it('skips overlapping sync runs and stays resilient when jobs fail', async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    hasActiveSyncRunMock.mockResolvedValueOnce(true);
    runAutoServiceNowSyncMock.mockRejectedValueOnce(new Error('SNOW timeout'));
    await startBackgroundSchedulers(logger);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(runAutoCentreonSyncMock).not.toHaveBeenCalled();
    expect(getSchedulerStatus().centreon.lastStatus).toBe('skipped');

    hasActiveSyncRunMock.mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(getSchedulerStatus().serviceNow.lastStatus).toBe('failed');
    expect(getSchedulerStatus().serviceNow.lastError).toBe('SNOW timeout');
    expect(logger.warn).toHaveBeenCalled();
  });

  it('disables schedules when rescheduling with autoSyncEnabled=false', async () => {
    await startBackgroundSchedulers();
    getServiceNowConfigMock.mockResolvedValue({
      autoSyncEnabled: false,
      catalogSyncIntervalMinutes: 10,
    });
    getCentreonConfigMock.mockResolvedValue({
      autoSyncEnabled: false,
      pollingIntervalSeconds: 60,
    });
    getDbSnapshotConfigMock.mockResolvedValue({ enabled: false, intervalHours: 24 });

    await rescheduleBackgroundSchedulers();
    const status = getSchedulerStatus();
    expect(status.serviceNow.nextRunAt).toBeNull();
    expect(status.centreon.nextRunAt).toBeNull();
    expect(status.dbSnapshots.nextRunAt).toBeNull();
  });
});
