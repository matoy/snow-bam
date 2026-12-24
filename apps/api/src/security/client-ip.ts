import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';
import { normalizeIP } from '@fastify/rate-limit';

const NAMED_RANGES = new Set(['loopback', 'linklocal', 'uniquelocal']);
const MAX_PROXY_HOPS = 10;

export type TrustProxySetting = false | string[] | ((address: string, hop: number) => boolean);

function isAddressOrCidr(value: string): boolean {
  const [address = '', prefix, ...rest] = value.split('/');
  const version = isIP(address);
  if (version === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  return /^\d{1,3}$/.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128);
}

function trustHops(count: number) {
  return (_address: string, hop: number) => hop < count;
}

/**
 * Trusting every proxy would let any client forge X-Forwarded-For, so only a hop count or an
 * explicit list of proxy addresses is accepted. Azure App Service always sits behind one front end.
 */
export function parseTrustProxy(
  raw: string | undefined,
  runsOnAzureAppService = false,
): TrustProxySetting {
  const value = raw?.trim() ?? '';
  if (value === '') return runsOnAzureAppService ? trustHops(1) : false;
  if (value === 'false' || value === '0') return false;
  if (/^\d+$/.test(value)) {
    const hops = Number(value);
    if (hops <= MAX_PROXY_HOPS) return trustHops(hops);
  } else {
    const entries = value.split(',').map((entry) => entry.trim());
    if (entries.every((entry) => NAMED_RANGES.has(entry) || isAddressOrCidr(entry))) return entries;
  }
  throw new Error(
    'TRUST_PROXY must be "false", a number of proxy hops (1-10), or a comma-separated list of proxy IPs/CIDRs',
  );
}

/** Azure App Service forwards "ip:port", which would otherwise give each connection its own identity. */
export function stripPort(address: string): string {
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(address);
  if (bracketed?.[1]) return bracketed[1];
  const ipv4 = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(address);
  return ipv4?.[1] ?? address;
}

export function getClientIp(req: FastifyRequest): string {
  return stripPort(req.ip);
}

export function rateLimitKey(req: FastifyRequest): string {
  return normalizeIP(getClientIp(req));
}
