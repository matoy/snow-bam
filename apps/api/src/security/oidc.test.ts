import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OidcConfig } from '@snow-bam/shared';
import { eq } from 'drizzle-orm';
import { resetEnvCache } from '../config.js';
import { closeDb, getDb } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { oidcAuthStates, users } from '../db/schema.js';

const discoveryMock = vi.fn();
const buildAuthorizationUrlMock = vi.fn();
const authorizationCodeGrantMock = vi.fn();

vi.mock('openid-client', () => ({
  discovery: (...args: unknown[]) => discoveryMock(...args),
  buildAuthorizationUrl: (...args: unknown[]) => buildAuthorizationUrlMock(...args),
  authorizationCodeGrant: (...args: unknown[]) => authorizationCodeGrantMock(...args),
}));

import {
  buildOidcAuthorizationUrl,
  getOidcRedirectUri,
  handleOidcCallback,
  resolveIssuerUrl,
  sanitizeRedirectPath,
  testOidcDiscovery,
} from './oidc.js';

const sampleConfig: OidcConfig = {
  enabled: true,
  tenantId: '11111111-2222-3333-4444-555555555555',
  issuerUrl: '',
  clientId: 'client-id-123',
  scopes: 'openid profile email',
  breakGlassLocalEnabled: true,
};

describe('OIDC helpers', () => {
  beforeAll(() => {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ?? 'postgresql://unit:unit@127.0.0.1:5432/unit';
    process.env.APP_ENCRYPTION_KEY =
      process.env.APP_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.SESSION_SECRET =
      process.env.SESSION_SECRET ?? 'oidc-unit-test-session-secret-min-32-chars!!';
    process.env.APP_BASE_URL = 'https://bam.example.com/';
    resetEnvCache();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('computes redirect URI and resolves tenant/custom issuer URLs', () => {
    expect(getOidcRedirectUri()).toBe('https://bam.example.com/api/v1/auth/oidc/callback');
    expect(resolveIssuerUrl(sampleConfig)).toBe(
      'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0',
    );
    expect(
      resolveIssuerUrl({ ...sampleConfig, issuerUrl: 'https://idp.corp.local/realms/main/' }),
    ).toBe('https://idp.corp.local/realms/main');
    expect(() => resolveIssuerUrl({ ...sampleConfig, tenantId: '', issuerUrl: '' })).toThrow(
      /Tenant ID or Issuer URL/i,
    );
  });

  it('keeps same-origin redirect paths and rejects open-redirect variants', () => {
    expect(sanitizeRedirectPath('/catalog?domain=a#top')).toBe('/catalog?domain=a#top');
    expect(sanitizeRedirectPath('/apps/x/../y')).toBe('/apps/y');
    for (const unsafe of [
      undefined,
      ['/catalog'],
      '',
      'catalog',
      'https://evil.com',
      '//evil.com',
      '/\\evil.com',
      '/\\/evil.com',
      '\\\\evil.com',
      '/\t/evil.com',
      '/\n/evil.com',
      'javascript:alert(1)',
    ]) {
      expect(sanitizeRedirectPath(unsafe)).toBe('/');
    }
  });

  it('handles discovery success, missing clientId, and failure', async () => {
    discoveryMock.mockResolvedValueOnce({
      serverMetadata: () => ({
        issuer: 'https://login.microsoftonline.com/test/v2.0',
        authorization_endpoint: 'https://login.microsoftonline.com/test/oauth2/v2.0/authorize',
      }),
    });
    const ok = await testOidcDiscovery(sampleConfig, 'secret');
    expect(ok.ok).toBe(true);
    expect(ok.issuer).toContain('login.microsoftonline.com');

    const missing = await testOidcDiscovery({ ...sampleConfig, clientId: '  ' }, 'secret');
    expect(missing.ok).toBe(false);

    discoveryMock.mockRejectedValueOnce(new Error('network down'));
    const fail = await testOidcDiscovery(sampleConfig, 'secret');
    expect(fail).toEqual({ ok: false, message: 'network down' });
  });
});

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)('OIDC PKCE & callback DB flows', () => {
  beforeAll(async () => {
    process.env.APP_ENCRYPTION_KEY =
      process.env.APP_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.SESSION_SECRET =
      process.env.SESSION_SECRET ?? 'oidc-db-test-session-secret-min-32-chars!!';
    process.env.APP_BASE_URL = 'https://bam.example.com';
    resetEnvCache();
    await runMigrations();
  });

  afterAll(async () => {
    await closeDb();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    discoveryMock.mockResolvedValue({ serverMetadata: () => ({}) });
  });

  it('creates PKCE S256 auth URL and reconciles INVITED -> ACTIVE user on callback', async () => {
    const db = getDb();
    const invitedEmail = `oidc-invited-${Date.now()}@example.com`;
    const subject = `sub-invited-${Date.now()}`;
    const [invited] = await db
      .insert(users)
      .values({
        email: invitedEmail,
        displayName: 'Invited User',
        status: 'INVITED',
        isLocalAccount: false,
      })
      .returning();

    let capturedState = '';
    buildAuthorizationUrlMock.mockImplementationOnce((_cfg, params: Record<string, string>) => {
      capturedState = params.state ?? '';
      expect(params.code_challenge_method).toBe('S256');
      expect(params.code_challenge).toBeTruthy();
      return new URL(
        `https://idp.example.com/authorize?state=${encodeURIComponent(capturedState)}`,
      );
    });

    const authUrl = await buildOidcAuthorizationUrl(sampleConfig, 'secret', '//evil.com');
    expect(authUrl).toContain(capturedState);

    const [stored] = await db
      .select()
      .from(oidcAuthStates)
      .where(eq(oidcAuthStates.state, capturedState));
    expect(stored?.redirectTo).toBe('/'); // sanitized unsafe protocol-relative redirect

    authorizationCodeGrantMock.mockResolvedValueOnce({
      claims: () => ({
        sub: subject,
        email: invitedEmail,
        name: 'Activated User',
      }),
    });

    const res = await handleOidcCallback(
      sampleConfig,
      'secret',
      new URL(`https://bam.example.com/api/v1/auth/oidc/callback?state=${capturedState}&code=abc`),
    );
    expect(res.userId).toBe(invited!.id);
    expect(res.redirectTo).toBe('/');

    const [updated] = await db.select().from(users).where(eq(users.id, invited!.id));
    expect(updated?.status).toBe('ACTIVE');
    expect(updated?.oidcSubject).toBe(subject);
    expect(updated?.displayName).toBe('Activated User');

    // One-time state must be consumed
    await expect(
      handleOidcCallback(
        sampleConfig,
        'secret',
        new URL(
          `https://bam.example.com/api/v1/auth/oidc/callback?state=${capturedState}&code=abc`,
        ),
      ),
    ).rejects.toThrow(/Invalid or expired OIDC state/i);

    await db.delete(users).where(eq(users.id, invited!.id));
  });

  it('rejects DISABLED user and creates first-time active user', async () => {
    const db = getDb();
    const disabledEmail = `oidc-disabled-${Date.now()}@example.com`;
    const disabledSubject = `sub-disabled-${Date.now()}`;
    const [disabled] = await db
      .insert(users)
      .values({
        email: disabledEmail,
        displayName: 'Disabled User',
        status: 'DISABLED',
        oidcSubject: disabledSubject,
        isLocalAccount: false,
      })
      .returning();

    const state1 = `st-dis-${Date.now()}`;
    await db.insert(oidcAuthStates).values({
      state: state1,
      nonce: 'n1',
      codeVerifier: 'v1',
      redirectTo: '/domains',
      expiresAt: new Date(Date.now() + 60_000),
    });

    authorizationCodeGrantMock.mockResolvedValueOnce({
      claims: () => ({ sub: disabledSubject, email: disabledEmail, name: 'Disabled User' }),
    });
    await expect(
      handleOidcCallback(
        sampleConfig,
        'secret',
        new URL(`https://bam.example.com/api/v1/auth/oidc/callback?state=${state1}&code=x`),
      ),
    ).rejects.toThrow(/disabled/i);

    const newEmail = `oidc-new-${Date.now()}@example.com`;
    const state2 = `st-new-${Date.now()}`;
    await db.insert(oidcAuthStates).values({
      state: state2,
      nonce: 'n2',
      codeVerifier: 'v2',
      redirectTo: '/catalog',
      expiresAt: new Date(Date.now() + 60_000),
    });
    authorizationCodeGrantMock.mockResolvedValueOnce({
      claims: () => ({ sub: `sub-new-${Date.now()}`, email: newEmail, name: 'Brand New' }),
    });
    const createdRes = await handleOidcCallback(
      sampleConfig,
      'secret',
      new URL(`https://bam.example.com/api/v1/auth/oidc/callback?state=${state2}&code=y`),
    );
    expect(createdRes.redirectTo).toBe('/catalog');

    await db.delete(users).where(eq(users.id, disabled!.id));
    await db.delete(users).where(eq(users.id, createdRes.userId));
  });
});
