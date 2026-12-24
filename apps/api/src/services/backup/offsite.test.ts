import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env: { BACKUP_BLOB_CONTAINER_URL?: string } = {};
const recordAuditMock = vi.fn();
const dispatchAdminAlertMock = vi.fn();
const createDatabaseSnapshotMock = vi.fn();

vi.mock('../../config.js', () => ({ getEnv: () => env }));
vi.mock('../audit.service.js', () => ({
  recordAudit: (...args: unknown[]) => recordAuditMock(...args),
}));
vi.mock('../notification.service.js', () => ({
  dispatchAdminAlert: (...args: unknown[]) => dispatchAdminAlertMock(...args),
}));
vi.mock('./snapshots.js', () => ({
  createDatabaseSnapshot: (...args: unknown[]) => createDatabaseSnapshotMock(...args),
}));

const { buildSnapshotBlobUrl, copySnapshotOffsite } = await import('./offsite.js');
const { runScheduledSnapshot } = await import('./scheduled.js');

const snapshot = {
  id: 'snap-1',
  trigger: 'scheduled',
  createdAt: new Date('2025-01-02T03:04:05.678Z'),
  gzip: Buffer.from('data'),
};
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  recordAuditMock.mockResolvedValue(undefined);
  dispatchAdminAlertMock.mockResolvedValue({ inAppCount: 1, errors: [] });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  delete env.BACKUP_BLOB_CONTAINER_URL;
});

describe('copySnapshotOffsite', () => {
  it('keeps the SAS query when building the blob URL', () => {
    expect(
      buildSnapshotBlobUrl('https://acc.blob.core.windows.net/backups/?sv=1&sig=abc', 'a b.gz'),
    ).toBe('https://acc.blob.core.windows.net/backups/a%20b.gz?sv=1&sig=abc');
  });

  it('does nothing without a configured container', async () => {
    expect(await copySnapshotOffsite(snapshot)).toBe('skipped');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uploads a block blob and audits the copy', async () => {
    env.BACKUP_BLOB_CONTAINER_URL = 'https://acc.blob.core.windows.net/backups?sig=secret';
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));

    expect(await copySnapshotOffsite(snapshot)).toBe('copied');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://acc.blob.core.windows.net/backups/snow-bam-scheduled-2025-01-02T03-04-05.json.gz?sig=secret',
    );
    expect(init.method).toBe('PUT');
    expect(init.headers).toMatchObject({ 'x-ms-blob-type': 'BlockBlob' });
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'db.snapshot_offsite_copied', targetId: 'snap-1' }),
    );
    expect(dispatchAdminAlertMock).not.toHaveBeenCalled();
  });

  it('audits and alerts on failure without leaking the SAS token', async () => {
    env.BACKUP_BLOB_CONTAINER_URL = 'https://acc.blob.core.windows.net/backups?sig=secret';
    fetchMock.mockResolvedValue(new Response(null, { status: 403 }));

    expect(await copySnapshotOffsite(snapshot)).toBe('failed');
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'db.snapshot_offsite_failed' }),
    );
    expect(dispatchAdminAlertMock).toHaveBeenCalledOnce();
    const logged = JSON.stringify([recordAuditMock.mock.calls, dispatchAdminAlertMock.mock.calls]);
    expect(logged).toContain('HTTP 403');
    expect(logged).not.toContain('secret');
  });
});

describe('runScheduledSnapshot', () => {
  it('audits a successful scheduled snapshot', async () => {
    createDatabaseSnapshotMock.mockResolvedValue({
      id: 'snap-2',
      label: null,
      includeSecrets: false,
      sizeBytes: 10,
    });

    await runScheduledSnapshot();
    expect(createDatabaseSnapshotMock).toHaveBeenCalledWith({ trigger: 'scheduled' });
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'db.snapshot_created', targetId: 'snap-2' }),
    );
    expect(dispatchAdminAlertMock).not.toHaveBeenCalled();
  });

  it('audits, alerts administrators and rethrows on failure', async () => {
    createDatabaseSnapshotMock.mockRejectedValue(new Error('disk full'));

    await expect(runScheduledSnapshot()).rejects.toThrow('disk full');
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'db.snapshot_failed' }),
    );
    expect(dispatchAdminAlertMock).toHaveBeenCalledWith(
      expect.objectContaining({ body: expect.stringContaining('disk full') }),
    );
  });
});
