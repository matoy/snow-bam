import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import zlib from 'node:zlib';

const HTTP_AGENT_CACHE = new Map<string, http.Agent>();
const HTTPS_AGENT_CACHE = new Map<string, https.Agent>();
const MAX_CACHED_AGENTS = 16;

function getKeepAliveAgent(
  isHttps: boolean,
  verifyTls: boolean,
  customCaPem: string,
): http.Agent | https.Agent {
  if (!isHttps) {
    let agent = HTTP_AGENT_CACHE.get('default');
    if (!agent) {
      agent = new http.Agent({ keepAlive: true, keepAliveMsecs: 30_000, maxSockets: 24 });
      HTTP_AGENT_CACHE.set('default', agent);
    }
    return agent;
  }

  const caHash = customCaPem
    ? crypto.createHash('sha256').update(customCaPem).digest('hex').slice(0, 16)
    : 'none';
  const key = `${verifyTls ? 'verify' : 'insecure'}:${caHash}`;
  let agent = HTTPS_AGENT_CACHE.get(key);
  if (!agent) {
    if (HTTPS_AGENT_CACHE.size >= MAX_CACHED_AGENTS) {
      const oldestKey = HTTPS_AGENT_CACHE.keys().next().value;
      if (oldestKey) {
        HTTPS_AGENT_CACHE.get(oldestKey)?.destroy();
        HTTPS_AGENT_CACHE.delete(oldestKey);
      }
    }
    agent = new https.Agent({
      keepAlive: true,
      keepAliveMsecs: 30_000,
      maxSockets: 24,
      rejectUnauthorized: verifyTls,
      ...(customCaPem ? { ca: [...tls.rootCertificates, customCaPem] } : {}),
    });
    HTTPS_AGENT_CACHE.set(key, agent);
  }
  return agent;
}

function decodeBody(raw: Buffer, contentEncoding: string | undefined): Buffer {
  if (raw.length === 0 || !contentEncoding) return raw;
  const encoding = contentEncoding.trim().toLowerCase();
  if (encoding === 'gzip' || encoding === 'x-gzip') return zlib.gunzipSync(raw);
  if (encoding === 'deflate') return zlib.inflateSync(raw);
  if (encoding === 'br') return zlib.brotliDecompressSync(raw);
  return raw;
}

export interface TlsHttpRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  verifyTls?: boolean;
  customCaCertPem?: string;
}

export interface TlsHttpResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json<T>(): Promise<T>;
}

/**
 * Unwraps nested Error / cause chains (e.g. undici `TypeError: fetch failed` + TLS/DNS error)
 * so operators see the concrete root cause instead of a generic message.
 */
export function formatHttpError(err: unknown): string {
  if (!(err instanceof Error)) {
    return String(err);
  }
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = err;

  while (current && !seen.has(current)) {
    seen.add(current);
    if (current instanceof Error) {
      const code = (current as { code?: unknown }).code;
      const msg = current.message?.trim();
      if (typeof code === 'string' && code && (!msg || !msg.includes(code))) {
        parts.push(msg ? `${msg} (${code})` : code);
      } else if (msg) {
        parts.push(msg);
      }
      current = (current as { cause?: unknown }).cause;
    } else {
      parts.push(String(current));
      break;
    }
  }

  return parts.join(': ') || 'HTTP request failed';
}

/**
 * Performs an HTTP/HTTPS request using Node built-in modules with per-connector TLS control:
 * - Honors `verifyTls: false` (`rejectUnauthorized: false`) when explicitly configured by Global Admin.
 * - Supports trusting an additional corporate/internal CA certificate (`customCaCertPem`) stored in PostgreSQL
 *   without modifying the container filesystem or disabling TLS verification.
 */
export function requestWithTls(
  rawUrl: string,
  opts: TlsHttpRequestOptions = {},
): Promise<TlsHttpResponse> {
  const parsed = new URL(rawUrl);
  const isHttps = parsed.protocol === 'https:';
  const method = opts.method ?? 'GET';
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };

  if (!headers['Accept-Encoding'] && !headers['accept-encoding']) {
    headers['Accept-Encoding'] = 'gzip, deflate';
  }
  if (opts.body !== undefined && !headers['Content-Length'] && !headers['content-length']) {
    headers['Content-Length'] = String(Buffer.byteLength(opts.body, 'utf8'));
  }

  const verifyTls = opts.verifyTls !== false;
  const customCa = opts.customCaCertPem?.trim() ?? '';
  const agent = getKeepAliveAgent(isHttps, verifyTls, customCa);

  const requestOptions: https.RequestOptions = {
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    port: parsed.port || undefined,
    path: `${parsed.pathname}${parsed.search}`,
    method,
    headers,
    agent,
  };

  if (isHttps) {
    requestOptions.rejectUnauthorized = verifyTls;
    if (customCa) {
      requestOptions.ca = [...tls.rootCertificates, customCa];
    }
  }

  const client = isHttps ? https : http;

  return new Promise<TlsHttpResponse>((resolve, reject) => {
    const req = client.request(requestOptions, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer | string) => {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      });
      res.on('error', (err) => reject(err));
      res.on('end', () => {
        try {
          const status = res.statusCode ?? 0;
          const encoding =
            typeof res.headers['content-encoding'] === 'string'
              ? res.headers['content-encoding']
              : undefined;
          const bodyText = decodeBody(Buffer.concat(chunks), encoding).toString('utf8');
          resolve({
            ok: status >= 200 && status < 300,
            status,
            async text() {
              return bodyText;
            },
            async json<T>() {
              return JSON.parse(bodyText) as T;
            },
          });
        } catch (err) {
          reject(err);
        }
      });
    });

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });

    req.on('error', (err) => reject(err));

    if (opts.body !== undefined) {
      req.write(opts.body, 'utf8');
    }
    req.end();
  });
}
