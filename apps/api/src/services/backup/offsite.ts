import { getEnv } from '../../config.js';
import { recordAudit } from '../audit.service.js';
import { dispatchAdminAlert } from '../notification.service.js';
import { BackupValidationError } from './payload.js';

const BLOB_API_VERSION = '2023-11-03';
const UPLOAD_TIMEOUT_MS = 120_000;
const MAX_OFFSITE_COMPRESSED_BYTES = 50 * 1024 * 1024;
const AZURE_STORAGE_RESOURCE = 'https://storage.azure.com/';

export const OFFSITE_BLOB_NAME_RE =
  /^snow-bam-[a-z0-9_-]+-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.json\.gz$/;

export interface OffsiteSnapshotSummary {
  name: string;
  sizeBytes: number;
  lastModified: string;
  trigger: string;
}

let cachedMiToken: { token: string; expiresAtMs: number } | null = null;

export function resetManagedIdentityTokenCache(): void {
  cachedMiToken = null;
}

export function isOffsiteBackupConfigured(): boolean {
  return Boolean(getEnv().BACKUP_BLOB_CONTAINER_URL);
}

export function validateOffsiteBlobName(blobName: string): string {
  if (!OFFSITE_BLOB_NAME_RE.test(blobName)) {
    throw new BackupValidationError('Invalid off-site snapshot blob name');
  }
  return blobName;
}

export function buildSnapshotBlobUrl(containerUrl: string, blobName: string): string {
  const url = new URL(containerUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/${encodeURIComponent(blobName)}`;
  return url.toString();
}

export function snapshotBlobName(trigger: string, createdAt: Date): string {
  const stamp = createdAt.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `snow-bam-${trigger}-${stamp}.json.gz`;
}

function buildListBlobsUrl(containerUrl: string): string {
  const url = new URL(containerUrl);
  url.searchParams.set('restype', 'container');
  url.searchParams.set('comp', 'list');
  url.searchParams.set('prefix', 'snow-bam-');
  return url.toString();
}

async function getManagedIdentityHeaders(containerUrl: string): Promise<Record<string, string>> {
  const parsed = new URL(containerUrl);
  // If a SAS query string is explicitly provided, authenticate via SAS.
  if (parsed.search.length > 0) {
    return { 'x-ms-version': BLOB_API_VERSION };
  }

  const now = Date.now();
  if (cachedMiToken && cachedMiToken.expiresAtMs - 60_000 > now) {
    return {
      'x-ms-version': BLOB_API_VERSION,
      Authorization: `Bearer ${cachedMiToken.token}`,
    };
  }

  const identityEndpoint = process.env.IDENTITY_ENDPOINT;
  const identityHeader = process.env.IDENTITY_HEADER;
  const tokenUrl =
    identityEndpoint && identityHeader
      ? `${identityEndpoint}?api-version=2019-08-01&resource=${encodeURIComponent(AZURE_STORAGE_RESOURCE)}`
      : `http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=${encodeURIComponent(AZURE_STORAGE_RESOURCE)}`;
  const reqHeaders: Record<string, string> =
    identityEndpoint && identityHeader
      ? { 'X-IDENTITY-HEADER': identityHeader }
      : { Metadata: 'true' };

  const resp = await fetch(tokenUrl, {
    method: 'GET',
    headers: reqHeaders,
    signal: AbortSignal.timeout(10_000),
  });
  if (!resp.ok) {
    throw new Error(`Azure Managed Identity token request failed: HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as { access_token?: string; expires_on?: string | number };
  if (!data.access_token) {
    throw new Error('Azure Managed Identity response did not include access_token');
  }
  const expiresOnSec = Number(data.expires_on ?? 0);
  const expiresAtMs =
    Number.isFinite(expiresOnSec) && expiresOnSec > 0 ? expiresOnSec * 1000 : now + 300_000;
  cachedMiToken = { token: data.access_token, expiresAtMs };
  return {
    'x-ms-version': BLOB_API_VERSION,
    Authorization: `Bearer ${data.access_token}`,
  };
}

function decodeXmlEntity(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractXmlTag(block: string, tag: string): string | null {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
  return match?.[1] ? decodeXmlEntity(match[1].trim()) : null;
}

function parseTriggerFromBlobName(name: string): string {
  const match = /^snow-bam-([a-z0-9_-]+)-\d{4}-\d{2}-\d{2}T/.exec(name);
  return match?.[1] ?? 'unknown';
}

export function parseAzureBlobListXml(xml: string): OffsiteSnapshotSummary[] {
  const results: OffsiteSnapshotSummary[] = [];
  const blobRegex = /<Blob>([\s\S]*?)<\/Blob>/g;
  let match: RegExpExecArray | null;
  while ((match = blobRegex.exec(xml)) !== null) {
    const block = match[1] ?? '';
    const name = extractXmlTag(block, 'Name');
    if (!name || !OFFSITE_BLOB_NAME_RE.test(name)) continue;
    const sizeRaw = extractXmlTag(block, 'Content-Length');
    const lastModRaw = extractXmlTag(block, 'Last-Modified');
    const sizeBytes = Number(sizeRaw ?? 0);
    const parsedDate = lastModRaw ? new Date(lastModRaw) : null;
    results.push({
      name,
      sizeBytes: Number.isFinite(sizeBytes) && sizeBytes >= 0 ? sizeBytes : 0,
      lastModified:
        parsedDate && !Number.isNaN(parsedDate.getTime())
          ? parsedDate.toISOString()
          : new Date(0).toISOString(),
      trigger: parseTriggerFromBlobName(name),
    });
  }
  return results.sort((a, b) => b.lastModified.localeCompare(a.lastModified));
}

export async function listOffsiteSnapshots(): Promise<OffsiteSnapshotSummary[]> {
  const containerUrl = getEnv().BACKUP_BLOB_CONTAINER_URL;
  if (!containerUrl) return [];
  const headers = await getManagedIdentityHeaders(containerUrl);
  const resp = await fetch(buildListBlobsUrl(containerUrl), {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(30_000),
  });
  if (!resp.ok) {
    throw new Error(`Azure Blob listing failed: HTTP ${resp.status}`);
  }
  return parseAzureBlobListXml(await resp.text());
}

export async function downloadOffsiteSnapshot(blobName: string): Promise<Buffer> {
  const containerUrl = getEnv().BACKUP_BLOB_CONTAINER_URL;
  if (!containerUrl) {
    throw new Error('Azure Blob off-site backup is not configured');
  }
  const safeName = validateOffsiteBlobName(blobName);
  const headers = await getManagedIdentityHeaders(containerUrl);
  const resp = await fetch(buildSnapshotBlobUrl(containerUrl, safeName), {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });
  if (!resp.ok) {
    throw new Error(`Azure Blob download failed: HTTP ${resp.status}`);
  }
  const contentLength = Number(resp.headers.get('content-length') ?? 0);
  if (contentLength > MAX_OFFSITE_COMPRESSED_BYTES) {
    throw new BackupValidationError(
      'Off-site backup exceeds maximum allowed compressed size (50 MiB).',
    );
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.length > MAX_OFFSITE_COMPRESSED_BYTES) {
    throw new BackupValidationError(
      'Off-site backup exceeds maximum allowed compressed size (50 MiB).',
    );
  }
  return buf;
}

/**
 * Copies a snapshot to Azure Blob Storage when BACKUP_BLOB_CONTAINER_URL is set.
 * Authenticates via SAS token when query parameters are present, or Azure Managed Identity otherwise.
 * Failures never fail the snapshot itself: they are audited and reported to global administrators.
 */
export async function copySnapshotOffsite(snapshot: {
  id: string;
  trigger: string;
  createdAt: Date;
  gzip: Buffer;
}): Promise<'skipped' | 'copied' | 'failed'> {
  const containerUrl = getEnv().BACKUP_BLOB_CONTAINER_URL;
  if (!containerUrl) return 'skipped';

  const blobName = snapshotBlobName(snapshot.trigger, snapshot.createdAt);
  try {
    const authHeaders = await getManagedIdentityHeaders(containerUrl);
    const resp = await fetch(buildSnapshotBlobUrl(containerUrl, blobName), {
      method: 'PUT',
      headers: {
        ...authHeaders,
        'x-ms-blob-type': 'BlockBlob',
        'Content-Type': 'application/gzip',
      },
      body: new Uint8Array(snapshot.gzip),
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`Azure Blob upload failed: HTTP ${resp.status}`);
    await recordAudit({
      action: 'db.snapshot_offsite_copied',
      targetType: 'db_snapshot',
      targetId: snapshot.id,
      metadata: { blobName, sizeBytes: snapshot.gzip.length },
    });
    return 'copied';
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Azure Blob upload failed';
    await recordAudit({
      action: 'db.snapshot_offsite_failed',
      targetType: 'db_snapshot',
      targetId: snapshot.id,
      metadata: { blobName, error: message },
    });
    await dispatchAdminAlert({
      title: 'Database snapshot off-site copy failed',
      body: `Snapshot ${snapshot.id} could not be copied to Azure Blob Storage: ${message}`,
      metadata: { snapshotId: snapshot.id, blobName },
    }).catch(() => undefined);
    return 'failed';
  }
}
