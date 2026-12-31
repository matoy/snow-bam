export interface SnowFieldValue {
  display_value?: string;
  value?: string;
}

export function getSnowStr(record: Record<string, unknown>, key: string): string | null {
  const v = record[key];
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') {
    const obj = v as SnowFieldValue;
    const candidate = obj.display_value ?? obj.value ?? '';
    return candidate.trim() || null;
  }
  const s = String(v).trim();
  return s || null;
}

export function getSnowRawValue(record: Record<string, unknown>, key: string): string | null {
  const v = record[key];
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') {
    const obj = v as SnowFieldValue;
    const candidate = obj.value ?? obj.display_value ?? '';
    return candidate.trim() || null;
  }
  const s = String(v).trim();
  return s || null;
}

/**
 * Normalizes ServiceNow UTC timestamp strings ("YYYY-MM-DD HH:MM:SS") to ISO-8601 UTC
 * so browsers do not misinterpret them as local wall-clock time.
 */
export function parseSnowDateToIso(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed.replace(' ', 'T')}Z`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function formatUtcForSnow(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/**
 * Returns true when a ServiceNow CI operational_status represents a Retired CI
 * (display value "Retired" or standard ServiceNow code "6").
 */
export function isRetiredOperationalStatus(
  displayOrRaw: string | null | undefined,
  rawValue?: string | null,
): boolean {
  const d = (displayOrRaw ?? '').trim().toLowerCase();
  const r = (rawValue ?? '').trim().toLowerCase();
  return d === 'retired' || r === '6' || d === '6';
}

export class HttpStatusError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpStatusError';
  }
}

function isUriTooLongError(err: unknown): boolean {
  if (err instanceof HttpStatusError && err.status === 414) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /\bHTTP\s*414\b/i.test(msg);
}

/**
 * Runs an async mapper over items with bounded concurrency while preserving output order.
 */
export async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(items.length, Math.floor(concurrency)));
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  const worker = async () => {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx]!);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

/**
 * Splits items into chunks and recursively halves any chunk that triggers HTTP 414 URI Too Long
 * down to minChunkSize, preventing failures on very large CMDB Business Services.
 */
export async function runAdaptiveChunks<T, R>(
  items: T[],
  initialChunkSize: number,
  minChunkSize: number,
  fn: (chunk: T[]) => Promise<R[]>,
  concurrency = 1,
): Promise<R[]> {
  if (items.length === 0) return [];
  const step = Math.max(1, initialChunkSize);
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += step) {
    chunks.push(items.slice(i, i + step));
  }

  const runOne = async (chunk: T[]): Promise<R[]> => {
    try {
      return await fn(chunk);
    } catch (err) {
      if (isUriTooLongError(err) && chunk.length > minChunkSize) {
        const half = Math.max(minChunkSize, Math.floor(chunk.length / 2));
        if (half < chunk.length) {
          const left = await runOne(chunk.slice(0, half));
          const right = await runOne(chunk.slice(half));
          return [...left, ...right];
        }
      }
      throw err;
    }
  };

  const parts = await runWithConcurrency(chunks, concurrency, runOne);
  const results: R[] = [];
  for (const part of parts) {
    for (const row of part) results.push(row);
  }
  return results;
}
