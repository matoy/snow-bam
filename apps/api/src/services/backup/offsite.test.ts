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

const {
  buildSnapshotBlobUrl,
  copySnapshotOffsite,
  downloadOffsiteSnapshot,
  listOffsiteSnapshots,
  parseAzureBlobListXml,
  resetManagedIdentityTokenCache,
  validateOffsiteBlobName,
} = await import('./offsite.js');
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
  resetManagedIdentityTokenCache();
  delete env.BACKUP_BLOB_CONTAINER_URL;
  delete process.env.IDENTITY_ENDPOINT;
  delete process.env.IDENTITY_HEADER;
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

describe('off-site Azure Blob listing, download & Managed Identity', () => {
  it('validates blob names strictly against path traversal', () => {
    expect(validateOffsiteBlobName('snow-bam-scheduled-2026-12-31T08-00-00.json.gz')).toBe(
      'snow-bam-scheduled-2026-12-31T08-00-00.json.gz',
    );
    expect(() => validateOffsiteBlobName('../secret.json.gz')).toThrow(/Invalid off-site/);
    expect(() => validateOffsiteBlobName('other.json.gz')).toThrow(/Invalid off-site/);
  });

  it('parses Azure Blob list XML sorted newest first and ignores unrelated blobs', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <EnumerationResults><Blobs>
        <Blob>
          <Name>snow-bam-manual-2026-12-01T10-00-00.json.gz</Name>
          <Properties><Last-Modified>Tue, 01 Dec 2026 10:00:00 GMT</Last-Modified><Content-Length>1024</Content-Length></Properties>
        </Blob>
        <Blob>
          <Name>ignored-file.txt</Name>
          <Properties><Last-Modified>Thu, 31 Dec 2026 10:00:00 GMT</Last-Modified><Content-Length>5</Content-Length></Properties>
        </Blob>
        <Blob>
          <Name>snow-bam-scheduled-2026-12-30T10-00-00.json.gz</Name>
          <Properties><Last-Modified>Wed, 30 Dec 2026 10:00:00 GMT</Last-Modified><Content-Length>2048</Content-Length></Properties>
        </Blob>
      </Blobs></EnumerationResults>`;
    const parsed = parseAzureBlobListXml(xml);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.trigger).toBe('scheduled');
    expect(parsed[0]?.sizeBytes).toBe(2048);
    expect(parsed[1]?.trigger).toBe('manual');
  });

  it('authenticates via App Service Managed Identity when URL has no SAS query string', async () => {
    env.BACKUP_BLOB_CONTAINER_URL = 'https://acc.blob.core.windows.net/backups';
    process.env.IDENTITY_ENDPOINT = 'http://127.0.0.1:40342/msi/token';
    process.env.IDENTITY_HEADER = 'local-msi-header';

    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'mi-bearer-token',
            expires_on: String(Math.floor(Date.now() / 1000) + 3600),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          '<EnumerationResults><Blobs><Blob><Name>snow-bam-scheduled-2026-12-30T10-00-00.json.gz</Name><Properties><Last-Modified>Wed, 30 Dec 2026 10:00:00 GMT</Last-Modified><Content-Length>512</Content-Length></Properties></Blob></Blobs></EnumerationResults>',
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(Buffer.from('gzip-bytes'), { status: 200 }));

    const listed = await listOffsiteSnapshots();
    expect(listed).toHaveLength(1);
    const downloaded = await downloadOffsiteSnapshot(
      'snow-bam-scheduled-2026-12-30T10-00-00.json.gz',
    );
    expect(downloaded.toString()).toBe('gzip-bytes');
    // Token was cached across list + download (only 3 fetch calls total)
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [, listInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(listInit.headers).toMatchObject({ Authorization: 'Bearer mi-bearer-token' });
  });
});
