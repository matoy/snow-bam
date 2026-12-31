import http from 'node:http';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatHttpError, requestWithTls } from './http-client.js';

describe('http-client helpers', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/echo' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              method: req.method,
              auth: req.headers['x-auth-token'] ?? null,
              body: Buffer.concat(chunks).toString('utf8'),
            }),
          );
        });
        return;
      }
      if (req.url === '/slow') {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200);
            res.end('late');
          }
        }, 400);
        return;
      }
      if (req.url === '/gzip') {
        const compressed = zlib.gzipSync(
          JSON.stringify({
            ok: true,
            acceptedEncoding: req.headers['accept-encoding'] ?? '',
          }),
        );
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
        });
        res.end(compressed);
        return;
      }
      if (req.url === '/large') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('x'.repeat(2048));
        return;
      }
      if (req.url === '/gzip-bomb') {
        const compressed = zlib.gzipSync('a'.repeat(4096));
        res.writeHead(200, {
          'Content-Type': 'text/plain',
          'Content-Encoding': 'gzip',
        });
        res.end(compressed);
        return;
      }
      if (req.url === '/err') {
        res.writeHead(502, { 'Content-Type': 'text/plain' });
        res.end('bad gateway');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('unwraps nested fetch/TLS cause chains into clear diagnostic messages', () => {
    const inner = Object.assign(new Error('unable to verify the first certificate'), {
      code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    });
    const outer = new TypeError('fetch failed', { cause: inner });
    expect(formatHttpError(outer)).toBe(
      'fetch failed: unable to verify the first certificate (UNABLE_TO_VERIFY_LEAF_SIGNATURE)',
    );
    expect(formatHttpError('plain error')).toBe('plain error');
  });

  it('handles GET, POST JSON, non-2xx statuses, and timeouts', async () => {
    const getRes = await requestWithTls(`${baseUrl}/ok`);
    expect(getRes.ok).toBe(true);
    expect(getRes.status).toBe(200);
    expect(await getRes.json<{ ok: boolean }>()).toEqual({ ok: true });

    const postRes = await requestWithTls(`${baseUrl}/echo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AUTH-TOKEN': 'tok-123' },
      body: JSON.stringify({ hello: 'world' }),
    });
    expect(postRes.ok).toBe(true);
    expect(await postRes.json<{ method: string; auth: string; body: string }>()).toEqual({
      method: 'POST',
      auth: 'tok-123',
      body: '{"hello":"world"}',
    });

    const errRes = await requestWithTls(`${baseUrl}/err`);
    expect(errRes.ok).toBe(false);
    expect(errRes.status).toBe(502);
    expect(await errRes.text()).toBe('bad gateway');

    await expect(requestWithTls(`${baseUrl}/slow`, { timeoutMs: 100 })).rejects.toThrow(
      /timed out/i,
    );
  });

  it('requests gzip/deflate encoding and decompresses gzip JSON responses', async () => {
    const res = await requestWithTls(`${baseUrl}/gzip`);
    expect(res.ok).toBe(true);
    expect(await res.json<{ ok: boolean; acceptedEncoding: string }>()).toEqual({
      ok: true,
      acceptedEncoding: 'gzip, deflate',
    });
  });

  it('rejects oversized raw responses and compressed zip bombs asynchronously', async () => {
    await expect(requestWithTls(`${baseUrl}/large`, { maxResponseBytes: 1024 })).rejects.toThrow(
      /exceeded maximum allowed size/i,
    );

    await expect(
      requestWithTls(`${baseUrl}/gzip-bomb`, { maxResponseBytes: 1024 }),
    ).rejects.toThrow(/maxOutputLength|cannot create a buffer larger/i);
  });
});
