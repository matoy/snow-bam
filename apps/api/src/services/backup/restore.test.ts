import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@snow-bam/shared';
import { computeBackupChecksum, type DatabaseBackupTables } from './payload.js';

const recordAuditMock = vi.fn();
const getDbMock = vi.fn();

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
  it('aborts without touching the database when the pre-import snapshot fails', async () => {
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

    await expect(importDatabaseBackup(backup, actor)).rejects.toThrow(
      /safety snapshot could not be created \(disk full\).*not modified/,
    );
    expect(getDbMock).not.toHaveBeenCalled();
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        actor,
        action: 'db.import_aborted',
        metadata: { reason: 'safety_snapshot_failed', error: 'disk full' },
      }),
    );
  });
});
