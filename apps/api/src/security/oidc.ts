import * as oidc from 'openid-client';
import { eq, gt, and, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { oidcAuthStates, users } from '../db/schema.js';
import { getEnv } from '../config.js';
import { stripTrailingSlash } from './url.js';
import { generateOpaqueToken, derivePkceChallenge, generatePkceVerifier } from './crypto.js';
import type { OidcConfig } from '@snow-bam/shared';

const STATE_TTL_MS = 10 * 60 * 1000;

export function getOidcRedirectUri(): string {
  return `${stripTrailingSlash(getEnv().APP_BASE_URL)}/api/v1/auth/oidc/callback`;
}

export function resolveIssuerUrl(config: OidcConfig): string {
  if (config.issuerUrl.trim()) return stripTrailingSlash(config.issuerUrl.trim());
  if (config.tenantId.trim()) {
    return `https://login.microsoftonline.com/${encodeURIComponent(config.tenantId.trim())}/v2.0`;
  }
  throw new Error('Either OIDC Tenant ID or Issuer URL must be configured');
}

export async function testOidcDiscovery(
  config: OidcConfig,
  clientSecret: string | null,
): Promise<{ ok: boolean; issuer?: string; authorizationEndpoint?: string; message: string }> {
  try {
    const issuerUrl = resolveIssuerUrl(config);
    if (!config.clientId.trim()) {
      return { ok: false, message: 'OIDC Client ID is required' };
    }
    const discovered = await oidc.discovery(
      new URL(issuerUrl),
      config.clientId.trim(),
      clientSecret ?? undefined,
    );
    const meta = discovered.serverMetadata();
    return {
      ok: true,
      issuer: meta.issuer,
      authorizationEndpoint: meta.authorization_endpoint,
      message: 'OIDC discovery succeeded',
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'OIDC discovery failed',
    };
  }
}

const REDIRECT_CHECK_ORIGIN = 'http://snow-bam.invalid';

/**
 * Returns a same-origin relative path, or `/` for anything that could leave the application
 * (absolute or protocol-relative URLs, backslash variants such as `/\evil.com`, control characters).
 */
export function sanitizeRedirectPath(redirectTo: unknown): string {
  if (typeof redirectTo !== 'string' || !redirectTo.startsWith('/')) return '/';
  const hasUnsafeChar = [...redirectTo].some((c) => {
    const code = c.charCodeAt(0);
    return c === '\\' || code < 0x20 || code === 0x7f;
  });
  if (hasUnsafeChar) return '/';
  try {
    const resolved = new URL(redirectTo, REDIRECT_CHECK_ORIGIN);
    if (resolved.origin !== REDIRECT_CHECK_ORIGIN) return '/';
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return '/';
  }
}

export async function buildOidcAuthorizationUrl(
  config: OidcConfig,
  clientSecret: string,
  redirectTo: unknown = '/',
): Promise<string> {
  const issuerUrl = resolveIssuerUrl(config);
  const discovered = await oidc.discovery(new URL(issuerUrl), config.clientId.trim(), clientSecret);

  const state = generateOpaqueToken(24);
  const nonce = generateOpaqueToken(24);
  const codeVerifier = generatePkceVerifier();
  const codeChallenge = derivePkceChallenge(codeVerifier);
  const expiresAt = new Date(Date.now() + STATE_TTL_MS);

  const safeRedirect = sanitizeRedirectPath(redirectTo);
  const db = getDb();
  await db.insert(oidcAuthStates).values({
    state,
    nonce,
    codeVerifier,
    redirectTo: safeRedirect,
    expiresAt,
  });

  const redirectUrl = oidc.buildAuthorizationUrl(discovered, {
    redirect_uri: getOidcRedirectUri(),
    scope: config.scopes || 'openid profile email',
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return redirectUrl.href;
}

export interface OidcCallbackResult {
  userId: string;
  redirectTo: string;
}

/**
 * Completes Authorization Code + PKCE callback and reconciles pre-provisioned (INVITED) users by email.
 */
export async function handleOidcCallback(
  config: OidcConfig,
  clientSecret: string,
  currentUrl: URL,
): Promise<OidcCallbackResult> {
  const state = currentUrl.searchParams.get('state');
  if (!state) throw new Error('Missing OIDC state parameter');

  const db = getDb();
  const [stored] = await db
    .select()
    .from(oidcAuthStates)
    .where(and(eq(oidcAuthStates.state, state), gt(oidcAuthStates.expiresAt, sql`now()`)))
    .limit(1);

  if (!stored) {
    throw new Error('Invalid or expired OIDC state');
  }

  // Consume state immediately (one-time use)
  await db.delete(oidcAuthStates).where(eq(oidcAuthStates.state, state));

  const issuerUrl = resolveIssuerUrl(config);
  const discovered = await oidc.discovery(new URL(issuerUrl), config.clientId.trim(), clientSecret);

  const tokens = await oidc.authorizationCodeGrant(discovered, currentUrl, {
    pkceCodeVerifier: stored.codeVerifier,
    expectedState: stored.state,
    expectedNonce: stored.nonce,
    idTokenExpected: true,
  });

  const claims = tokens.claims();
  if (!claims) throw new Error('No ID token claims received from identity provider');

  const subject = claims.sub;
  const emailRaw =
    (typeof claims.email === 'string' && claims.email) ||
    (typeof claims.preferred_username === 'string' && claims.preferred_username) ||
    (typeof claims.upn === 'string' && claims.upn) ||
    '';

  if (!emailRaw || !emailRaw.includes('@')) {
    throw new Error('OIDC ID token did not contain a valid email claim');
  }

  const email = emailRaw.trim().toLowerCase();
  const displayName =
    (typeof claims.name === 'string' && claims.name.trim()) || email.split('@')[0] || email;

  // 1. Existing user bound to this OIDC subject
  const [bySubject] = await db.select().from(users).where(eq(users.oidcSubject, subject)).limit(1);

  if (bySubject) {
    if (bySubject.status === 'DISABLED') {
      throw new Error('User account is disabled');
    }
    await db
      .update(users)
      .set({ displayName, lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, bySubject.id));
    return { userId: bySubject.id, redirectTo: stored.redirectTo };
  }

  // 2. Reconcile pre-provisioned (INVITED) or existing user by verified email
  const [byEmail] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (byEmail) {
    if (byEmail.status === 'DISABLED') {
      throw new Error('User account is disabled');
    }
    await db
      .update(users)
      .set({
        oidcSubject: subject,
        displayName,
        status: 'ACTIVE',
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, byEmail.id));
    return { userId: byEmail.id, redirectTo: stored.redirectTo };
  }

  // 3. First-time user: create active user with no roles until assigned by a Manager/Admin
  const [created] = await db
    .insert(users)
    .values({
      email,
      displayName,
      oidcSubject: subject,
      status: 'ACTIVE',
      isLocalAccount: false,
      lastLoginAt: new Date(),
    })
    .returning({ id: users.id });

  if (!created) throw new Error('Failed to create user record');
  return { userId: created.id, redirectTo: stored.redirectTo };
}
