import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@snow-bam/shared';
import {
  BackupConflictError,
  BackupValidationError,
  SafetySnapshotError,
} from '../../services/backup/payload.js';

const requireGlobalAdminMock = vi.fn();
const importDatabaseBackupMock = vi.fn();
const getDatabaseSnapshotPayloadMock = vi.fn();
const isOffsiteBackupConfiguredMock = vi.fn();
const listOffsiteSnapshotsMock = vi.fn();
const downloadOffsiteSnapshotMock = vi.fn();
const previewDatabaseBackupMock = vi.fn();
const parseDatabaseBackupInputMock = vi.fn();
const recordAuditMock = vi.fn();

vi.mock('../../security/auth.js', () => ({
  requireGlobalAdmin: (...args: unknown[]) => requireGlobalAdminMock(...args),
}));
vi.mock('../../services/settings.service.js', () => ({
  updateDbSnapshotConfig: vi.fn(),
}));
vi.mock('../../services/scheduler.service.js', () => ({
  getSchedulerStatus: vi.fn(),
  rescheduleBackgroundSchedulers: vi.fn(),
}));
vi.mock('../../services/audit.service.js', () => ({
  recordAudit: (...args: unknown[]) => recordAuditMock(...args),
}));
vi.mock('../../services/backup.service.js', () => ({
  BackupConflictError,
  BackupValidationError,
  SafetySnapshotError,
  createDatabaseSnapshot: vi.fn(),
  deleteDatabaseSnapshot: vi.fn(),
  exportDatabaseBackupGzip: vi.fn(),
  getDatabaseSnapshotGzipBuffer: vi.fn(),
  getDatabaseSnapshotPayload: (...args: unknown[]) => getDatabaseSnapshotPayloadMock(...args),
  importDatabaseBackup: (...args: unknown[]) => importDatabaseBackupMock(...args),
  isOffsiteBackupConfigured: () => isOffsiteBackupConfiguredMock(),
  listDatabaseSnapshots: vi.fn(),
  listOffsiteSnapshots: () => listOffsiteSnapshotsMock(),
  downloadOffsiteSnapshot: (...args: unknown[]) => downloadOffsiteSnapshotMock(...args),
  parseDatabaseBackupInput: (...args: unknown[]) => parseDatabaseBackupInputMock(...args),
  previewDatabaseBackup: (...args: unknown[]) => previewDatabaseBackupMock(...args),
  validateOffsiteBlobName: (name: string) => {
    if (!/^snow-bam-[a-z0-9_-]+-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.json\.gz$/.test(name)) {
      throw new BackupValidationError('Invalid off-site snapshot blob name');
    }
    return name;
  },
}));

const { adminDatabaseRoutes } = await import('./database.routes.js');

const adminUser = {
  id: '00000000-0000-0000-0000-000000000001',
  email: 'admin@example.com',
  displayName: 'Admin',
  status: 'ACTIVE',
  globalRole: 'GLOBAL_ADMIN',
  isLocalAccount: true,
  oidcBound: false,
  locale: 'en',
  theme: 'light',
  domainMemberships: [],
  teamMemberships: [],
} satisfies AuthUser;

async function createApp() {
  const app = Fastify();
  await app.register(adminDatabaseRoutes);
  await app.ready();
  return app;
}

describe('adminDatabaseRoutes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireGlobalAdminMock.mockReturnValue(adminUser);
    recordAuditMock.mockResolvedValue(undefined);
  });

  it('returns 409 when restore conflicts with another locked operation', async () => {
    getDatabaseSnapshotPayloadMock.mockResolvedValue({ label: 'Snap', backup: {} });
    importDatabaseBackupMock.mockRejectedValue(
      new BackupConflictError('Another restore is in progress'),
    );
    const app = await createApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/db/snapshots/11111111-1111-4111-8111-111111111111/restore',
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('Another restore is in progress');
    await app.close();
  });

  it('returns 503 when restore aborts due to SafetySnapshotError', async () => {
    getDatabaseSnapshotPayloadMock.mockResolvedValue({ label: 'Snap', backup: {} });
    importDatabaseBackupMock.mockRejectedValue(new SafetySnapshotError('Safety snapshot failed'));
    const app = await createApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/db/snapshots/11111111-1111-4111-8111-111111111111/restore',
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe('Safety snapshot failed');
    await app.close();
  });

  it('returns 400 on invalid backup file payload', async () => {
    parseDatabaseBackupInputMock.mockRejectedValue(
      new BackupValidationError('Invalid backup format'),
    );
    const app = await createApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/db/import',
      payload: { bad: true },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it('lists off-site snapshots, rejects invalid blob names, and restores valid blobs', async () => {
    isOffsiteBackupConfiguredMock.mockReturnValue(true);
    listOffsiteSnapshotsMock.mockResolvedValue([
      {
        name: 'snow-bam-scheduled-2026-12-30T10-00-00.json.gz',
        sizeBytes: 1024,
        lastModified: '2026-12-30T10:00:00.000Z',
        trigger: 'scheduled',
      },
    ]);
    downloadOffsiteSnapshotMock.mockResolvedValue(Buffer.from('gzip'));
    parseDatabaseBackupInputMock.mockResolvedValue({ format: 'snow-bam-backup' });
    previewDatabaseBackupMock.mockResolvedValue({ checksumVerified: true });
    importDatabaseBackupMock.mockResolvedValue({ rowCounts: {}, safetySnapshotId: 's1' });

    const app = await createApp();
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/db/offsite-snapshots',
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().configured).toBe(true);
    expect(listRes.json().snapshots).toHaveLength(1);

    const badBlob = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/db/offsite-snapshots/bad-name/restore',
    });
    expect(badBlob.statusCode).toBe(400);

    const previewRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/db/offsite-snapshots/snow-bam-scheduled-2026-12-30T10-00-00.json.gz/preview',
    });
    expect(previewRes.statusCode).toBe(200);

    const restoreRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/db/offsite-snapshots/snow-bam-scheduled-2026-12-30T10-00-00.json.gz/restore',
    });
    expect(restoreRes.statusCode).toBe(200);
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'db.offsite_snapshot_restored' }),
    );
    await app.close();
  });

  it('denies non-admin requests when requireGlobalAdmin rejects', async () => {
    requireGlobalAdminMock.mockImplementation((_req, reply) => {
      reply.code(403).send({ error: 'Global admin required' });
      return null;
    });
    const app = await createApp();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/db/offsite-snapshots',
    });
    expect(res.statusCode).toBe(403);
    await app.close();
  });
});
