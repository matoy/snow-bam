import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiFetch } from './api';

describe('apiFetch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns parsed JSON and sets Content-Type for body requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const result = await apiFetch<{ ok: boolean }>('/api/v1/test', {
      method: 'POST',
      body: JSON.stringify({ hello: 'world' }),
    });
    expect(result).toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/test',
      expect.objectContaining({
        credentials: 'include',
        headers: expect.objectContaining({
          Accept: 'application/json',
          'Content-Type': 'application/json',
        }),
      }),
    );
  });

  it('returns undefined on HTTP 204', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await apiFetch('/api/v1/empty')).toBeUndefined();
  });

  it('throws ApiError with JSON error field or HTTP fallback', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Forbidden resource' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(apiFetch('/api/v1/secret')).rejects.toMatchObject({
      name: 'ApiError',
      status: 403,
      message: 'Forbidden resource',
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Server error', {
        status: 500,
        headers: { 'content-type': 'text/plain' },
      }),
    );
    await expect(apiFetch('/api/v1/fail')).rejects.toBeInstanceOf(ApiError);
  });
});
