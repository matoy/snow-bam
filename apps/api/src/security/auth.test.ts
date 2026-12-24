import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { resetEnvCache } from '../config.js';
import { buildApp } from '../app.js';
import { closeDb, getDb } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { oidcAuthStates, userSessions, users, rateLimitCounters } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import {
  HOST_SESSION_COOKIE_NAME,
  PASSIVE_REQUEST_HEADER,
  SESSION_COOKIE_NAME,
  getSessionCookieName,
  pruneExpiredAuthState,
  verifyCsrfOrigin,
} from './auth.js';
import { sha256Hex } from './crypto.js';

function createMockReply() {
  let statusCode = 200;
  let body: unknown = null;
  const reply = {
    code(c: number) {
      statusCode = c;
      return reply;
    },
    send(payload: unknown) {
      body = payload;
      return reply;
    },
  } as unknown as FastifyReply;
  return {
    reply,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe('verifyCsrfOrigin', () => {
  beforeAll(() => {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ?? 'postgresql://unit:unit@127.0.0.1:5432/unit';
    process.env.APP_ENCRYPTION_KEY =
      process.env.APP_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.SESSION_SECRET =
      process.env.SESSION_SECRET ?? 'csrf-unit-test-session-secret-min-32-chars!!';
    process.env.APP_BASE_URL = 'https://snowbam.example.com';
    resetEnvCache();
  });

  it('allows safe methods regardless of Origin or Sec-Fetch-Site', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      const mock = createMockReply();
      const req = {
        method,
        headers: {
          'sec-fetch-site': 'cross-site',
          origin: 'https://evil.example.com',
          host: 'snowbam.example.com',
        },
      } as unknown as FastifyRequest;
      expect(verifyCsrfOrigin(req, mock.reply)).toBe(true);
      expect(mock.getStatus()).toBe(200);
    }
  });

  it('blocks state-changing requests with Sec-Fetch-Site: cross-site', () => {
    const mock = createMockReply();
    const req = {
      method: 'POST',
      headers: {
        'sec-fetch-site': 'cross-site',
        origin: 'https://snowbam.example.com',
        host: 'snowbam.example.com',
      },
    } as unknown as FastifyRequest;
    expect(verifyCsrfOrigin(req, mock.reply)).toBe(false);
    expect(mock.getStatus()).toBe(403);
    expect(mock.getBody()).toEqual({ error: 'CSRF cross-site request blocked' });
  });

  it('allows matching Origin or matching Host header', () => {
    const sameEnv = createMockReply();
    expect(
      verifyCsrfOrigin(
        {
          method: 'POST',
          headers: { origin: 'https://snowbam.example.com', host: 'internal:8080' },
        } as unknown as FastifyRequest,
        sameEnv.reply,
      ),
    ).toBe(true);

    const sameHost = createMockReply();
    expect(
      verifyCsrfOrigin(
        {
          method: 'PATCH',
          headers: { origin: 'http://localhost:8080', host: 'localhost:8080' },
        } as unknown as FastifyRequest,
        sameHost.reply,
      ),
    ).toBe(true);
  });

  it('blocks mismatched or malformed Origin header', () => {
    const evil = createMockReply();
    expect(
      verifyCsrfOrigin(
        {
          method: 'DELETE',
          headers: { origin: 'https://attacker.example.org', host: 'snowbam.example.com' },
        } as unknown as FastifyRequest,
        evil.reply,
      ),
    ).toBe(false);
    expect(evil.getStatus()).toBe(403);

    const bad = createMockReply();
    expect(
      verifyCsrfOrigin(
        {
          method: 'POST',
          headers: { origin: 'not-a-valid-url', host: 'snowbam.example.com' },
        } as unknown as FastifyRequest,
        bad.reply,
      ),
    ).toBe(false);
    expect(bad.getStatus()).toBe(403);
  });

  it('validates Referer fallback when Origin is absent', () => {
    const ok = createMockReply();
    expect(
      verifyCsrfOrigin(
        {
          method: 'POST',
          headers: { referer: 'https://snowbam.example.com/admin', host: 'snowbam.example.com' },
        } as unknown as FastifyRequest,
        ok.reply,
      ),
    ).toBe(true);

    const denied = createMockReply();
    expect(
      verifyCsrfOrigin(
        {
          method: 'POST',
          headers: { referer: 'https://evil.example.org/phish', host: 'snowbam.example.com' },
        } as unknown as FastifyRequest,
        denied.reply,
      ),
    ).toBe(false);
    expect(denied.getStatus()).toBe(403);
    expect(denied.getBody()).toEqual({ error: 'CSRF referer check failed' });

    const malformed = createMockReply();
    expect(
      verifyCsrfOrigin(
        {
          method: 'POST',
          headers: { referer: ':::bad:::', host: 'snowbam.example.com' },
        } as unknown as FastifyRequest,
        malformed.reply,
      ),
    ).toBe(false);
    expect(malformed.getStatus()).toBe(403);
  });

  it('uses __Host- cookie prefix over HTTPS and standard name over HTTP', () => {
    expect(getSessionCookieName('https://snowbam.example.com')).toBe(HOST_SESSION_COOKIE_NAME);
    expect(getSessionCookieName('http://localhost:8080')).toBe(SESSION_COOKIE_NAME);
  });

  it('allows non-browser requests without Origin, Referer, or cross-site Fetch Metadata', () => {
    const mock = createMockReply();
    expect(
      verifyCsrfOrigin(
        { method: 'POST', headers: { host: 'snowbam.example.com' } } as unknown as FastifyRequest,
        mock.reply,
      ),
    ).toBe(true);
  });
});

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)('Auth security DB & HTTP hardening', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.APP_ENCRYPTION_KEY =
      process.env.APP_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.SESSION_SECRET =
      process.env.SESSION_SECRET ?? 'auth-db-test-session-secret-min-32-chars!!';
    process.env.APP_BASE_URL = 'http://localhost:8080';
    process.env.SERVE_STATIC = 'false';
    process.env.LOG_LEVEL = 'silent';
    resetEnvCache();
    await runMigrations();
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    if (app) await app.close();
    // Counters are stored in PostgreSQL, so an exhausted login limit would leak into other files
    await getDb().delete(rateLimitCounters);
    await closeDb();
  });

  it('prunes expired user_sessions and oidc_auth_states while keeping active rows', async () => {
    const db = getDb();
    const [admin] = await db.select({ id: users.id }).from(users).limit(1);
    expect(admin).toBeDefined();

    const expiredHash = `expired-token-hash-${Date.now()}`;
    const validHash = `valid-token-hash-${Date.now()}`;
    const expiredState = `expired-oidc-state-${Date.now()}`;
    const validState = `valid-oidc-state-${Date.now()}`;

    await db.insert(userSessions).values([
      {
        userId: admin!.id,
        tokenHash: expiredHash,
        expiresAt: new Date(Date.now() - 60_000),
      },
      {
        userId: admin!.id,
        tokenHash: validHash,
        expiresAt: new Date(Date.now() + 60_000),
      },
    ]);
    await db.insert(oidcAuthStates).values([
      {
        state: expiredState,
        nonce: 'n1',
        codeVerifier: 'v1',
        redirectTo: '/',
        expiresAt: new Date(Date.now() - 60_000),
      },
      {
        state: validState,
        nonce: 'n2',
        codeVerifier: 'v2',
        redirectTo: '/',
        expiresAt: new Date(Date.now() + 60_000),
      },
    ]);

    const result = await pruneExpiredAuthState();
    expect(result.deletedSessions).toBeGreaterThanOrEqual(1);
    expect(result.deletedOidcStates).toBeGreaterThanOrEqual(1);

    const remainingSessions = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.tokenHash, validHash));
    const goneSessions = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.tokenHash, expiredHash));
    expect(remainingSessions).toHaveLength(1);
    expect(goneSessions).toHaveLength(0);

    const remainingStates = await db
      .select()
      .from(oidcAuthStates)
      .where(eq(oidcAuthStates.state, validState));
    const goneStates = await db
      .select()
      .from(oidcAuthStates)
      .where(eq(oidcAuthStates.state, expiredState));
    expect(remainingStates).toHaveLength(1);
    expect(goneStates).toHaveLength(0);

    // cleanup
    await db.delete(userSessions).where(eq(userSessions.tokenHash, validHash));
    await db.delete(oidcAuthStates).where(eq(oidcAuthStates.state, validState));
  });

  it('expires idle sessions and ignores passive polling when tracking activity', async () => {
    const db = getDb();
    const [active] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.status, 'ACTIVE'))
      .limit(1);
    const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
    const tokens = { idle: `idle-${Date.now()}`, recent: `recent-${Date.now()}` };
    await db.insert(userSessions).values([
      {
        userId: active!.id,
        tokenHash: sha256Hex(tokens.idle),
        expiresAt: new Date(Date.now() + 86_400_000),
        lastSeenAt: minutesAgo(481),
      },
      {
        userId: active!.id,
        tokenHash: sha256Hex(tokens.recent),
        expiresAt: new Date(Date.now() + 86_400_000),
        lastSeenAt: minutesAgo(5),
      },
    ]);
    const me = (token: string, headers: Record<string, string> = {}) =>
      app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        cookies: { [SESSION_COOKIE_NAME]: token },
        headers,
      });
    const lastSeen = async (token: string) =>
      (
        await db
          .select({ lastSeenAt: userSessions.lastSeenAt })
          .from(userSessions)
          .where(eq(userSessions.tokenHash, sha256Hex(token)))
      )[0]?.lastSeenAt;

    expect((await me(tokens.idle)).json().user).toBeNull();

    const before = await lastSeen(tokens.recent);
    expect((await me(tokens.recent, { [PASSIVE_REQUEST_HEADER]: '1' })).json().user.id).toBe(
      active!.id,
    );
    expect(await lastSeen(tokens.recent)).toEqual(before);
    await me(tokens.recent);
    expect((await lastSeen(tokens.recent))!.getTime()).toBeGreaterThan(before!.getTime());

    await pruneExpiredAuthState();
    expect(await lastSeen(tokens.idle)).toBeUndefined();
    await db.delete(userSessions).where(eq(userSessions.tokenHash, sha256Hex(tokens.recent)));
  });

  it('enforces global 2 MiB bodyLimit on regular API routes', async () => {
    const oversized = 'x'.repeat(2 * 1024 * 1024 + 512);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'a@b.com', password: oversized }),
    });
    expect(res.statusCode).toBe(413);
  });

  it('rate-limits POST /api/v1/auth/login after 25 attempts per minute', async () => {
    let saw429 = false;
    for (let i = 0; i < 27; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'nonexistent@example.com', password: 'WrongPassword!' },
      });
      if (res.statusCode === 429) {
        saw429 = true;
        break;
      }
    }
    expect(saw429).toBe(true);
  });
});
