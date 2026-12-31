import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@snow-bam/shared';
import {
  BackupConflictError,
  BackupValidationError,
  computeBackupChecksum,
  getBackupTimestampKeys,
  parseDatabaseBackupInput,
  SafetySnapshotError,
  validateBackupOrThrow,
  type DatabaseBackupTables,
} from './payload.js';

const recordAuditMock = vi.fn();
const getDbMock = vi.fn();
const tryAcquireAdvisoryLocksMock = vi.fn();

vi.mock('../../db/advisory-lock.js', () => ({
  ADVISORY_LOCKS: {
    migrations: 738492011,
    serviceNowSync: 738492012,
    centreonSync: 738492013,
    dbSnapshot: 738492014,
    fullSync: 738492015,
    dbRestore: 738492016,
  },
  tryAcquireAdvisoryLocks: (...args: unknown[]) => tryAcquireAdvisoryLocksMock(...args),
}));
vi.mock('../../db/client.js', () => ({ getDb: () => getDbMock() }));
vi.mock('../audit.service.js', () => ({
  recordAudit: (...args: unknown[]) => recordAuditMock(...args),
}));
vi.mock('../diagram.service.js', () => ({ invalidateHealthSummaryCache: vi.fn() }));
vi.mock('../scheduler.service.js', () => ({ rescheduleBackgroundSchedulers: vi.fn() }));
vi.mock('./preview.js', () => ({ countMissingAuditLogs: vi.fn() }));
vi.mock('./snapshots.js', () => ({
  createDatabaseSnapshot: () => Promise.reject(new Error('disk full')),
}));

const { importDatabaseBackup } = await import('./restore.js');

const tables: DatabaseBackupTables = {
  users: [],
  app_settings: [],
  domains: [],
  domain_memberships: [],
  teams: [],
  team_memberships: [],
  cmdb_items: [],
  cmdb_relations: [],
  domain_applications: [],
  team_applications: [],
  environment_diagrams: [],
  diagram_redundancy_groups: [],
  diagram_nodes: [],
  component_centreon_bindings: [],
  diagram_edges: [],
  diagram_annotations: [],
  downtime_executions: [],
};

describe('importDatabaseBackup safety snapshot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects with BackupConflictError (409) when advisory locks cannot be acquired', async () => {
    tryAcquireAdvisoryLocksMock.mockResolvedValue(null);
    const actor = { id: 'admin-1', email: 'admin@example.com' } as AuthUser;
    const backup = {
      format: 'snow-bam-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      includeSecrets: false,
      checksumSha256: computeBackupChecksum(tables),
      tables,
    };

    const err = await importDatabaseBackup(backup, actor).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BackupConflictError);
    expect((err as BackupConflictError).statusCode).toBe(409);
    expect(getDbMock).not.toHaveBeenCalled();
  });

  it('aborts without touching the database when the pre-import snapshot fails', async () => {
    const releaseLocks = vi.fn().mockResolvedValue(undefined);
    tryAcquireAdvisoryLocksMock.mockResolvedValue(releaseLocks);
    recordAuditMock.mockResolvedValue(undefined);
    const actor = { id: 'admin-1', email: 'admin@example.com' } as AuthUser;
    const backup = {
      format: 'snow-bam-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      includeSecrets: false,
      checksumSha256: computeBackupChecksum(tables),
      tables,
    };

    const err = await importDatabaseBackup(backup, actor).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SafetySnapshotError);
    expect((err as SafetySnapshotError).statusCode).toBe(503);
    expect((err as Error).message).toMatch(
      /safety snapshot could not be created \(disk full\).*not modified/,
    );
    expect(releaseLocks).toHaveBeenCalledTimes(1);
    expect(getDbMock).not.toHaveBeenCalled();
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        actor,
        action: 'db.import_aborted',
        metadata: { reason: 'safety_snapshot_failed', error: 'disk full' },
      }),
    );
  });

  it('derives timestamp keys dynamically from Drizzle schema and raises BackupValidationError', async () => {
    const keys = getBackupTimestampKeys();
    expect(keys.has('createdAt')).toBe(true);
    expect(keys.has('updatedAt')).toBe(true);
    expect(keys.has('lastLoginAt')).toBe(true);
    expect(keys.has('lastCmdbSyncAt')).toBe(true);
    expect(keys.has('startTime')).toBe(true);
    expect(keys.has('readAt')).toBe(true);

    expect(() => validateBackupOrThrow({ format: 'bad' })).toThrow(BackupValidationError);
    await expect(parseDatabaseBackupInput(Buffer.from('{not-json'))).rejects.toThrow(
      BackupValidationError,
    );
  });
});
