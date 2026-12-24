import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { getClientIp, parseTrustProxy, rateLimitKey, stripPort } from './client-ip.js';

async function resolveIp(setting: string | undefined, azure: boolean, forwardedFor: string) {
  const app = Fastify({ trustProxy: parseTrustProxy(setting, azure) });
  app.get('/', async (req) => ({ ip: getClientIp(req), key: rateLimitKey(req) }));
  const res = await app.inject({ url: '/', headers: { 'x-forwarded-for': forwardedFor } });
  await app.close();
  return res.json<{ ip: string; key: string }>();
}

describe('client IP resolution', () => {
  it('ignores X-Forwarded-For when no proxy is trusted', async () => {
    expect((await resolveIp(undefined, false, '203.0.113.9')).ip).toBe('127.0.0.1');
  });

  it('uses only the address added by the Azure front end, not forged ones', async () => {
    const { ip } = await resolveIp(undefined, true, '1.1.1.1, 203.0.113.9:51234');
    expect(ip).toBe('203.0.113.9');
  });

  it('supports explicit proxy ranges', async () => {
    const { ip } = await resolveIp('loopback, 10.0.0.0/8', false, '1.1.1.1, 203.0.113.9, 10.0.0.4');
    expect(ip).toBe('203.0.113.9');
  });

  it('groups IPv6 addresses of the same /64 for rate limiting', async () => {
    const first = await resolveIp('1', false, '[2001:db8:1:2::1]:443');
    const second = await resolveIp('1', false, '2001:db8:1:2:ffff::9');
    expect(first.key).toBe(second.key);
  });

  it('refuses to trust every proxy or malformed values', () => {
    for (const value of ['true', '11', 'proxy.local', '10.0.0.0/33', '10.0.0.1,,']) {
      expect(() => parseTrustProxy(value)).toThrow(/TRUST_PROXY/);
    }
    expect(parseTrustProxy('false', true)).toBe(false);
  });

  it('leaves plain addresses untouched when removing ports', () => {
    expect(stripPort('2001:db8::1')).toBe('2001:db8::1');
    expect(stripPort('192.0.2.1')).toBe('192.0.2.1');
  });
});
