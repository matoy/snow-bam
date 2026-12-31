import type { FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, gt, lte, or, sql } from 'drizzle-orm';
import type {
  AuthUser,
  DomainRole,
  GlobalRole,
  SupportedLocale,
  TeamRole,
  ThemeMode,
  UserStatus,
} from '@snow-bam/shared';
import {
  canAccessAdminSettings,
  canAssignAppsGlobally,
  canManageDomainApps,
  canManageDomains,
  canManageTeamMembers,
} from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  domainMemberships,
  domains,
  oidcAuthStates,
  teamMemberships,
  teams,
  userSessions,
  users,
} from '../db/schema.js';
import { generateOpaqueToken, sha256Hex } from './crypto.js';
import { getClientIp } from './client-ip.js';
import { getEnv } from '../config.js';

export const SESSION_COOKIE_NAME = 'snow_bam_session';
export const HOST_SESSION_COOKIE_NAME = '__Host-snow_bam_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000 * 7; // 7 days
// Background polling sends this header so it does not keep an idle session alive.
export const PASSIVE_REQUEST_HEADER = 'x-snow-bam-passive';
const LAST_SEEN_REFRESH_MS = 60_000;

export function getSessionCookieName(baseUrl?: string): string {
  const effectiveBaseUrl = baseUrl ?? getEnv().APP_BASE_URL;
  return effectiveBaseUrl.startsWith('https://') ? HOST_SESSION_COOKIE_NAME : SESSION_COOKIE_NAME;
}

function readSessionCookie(req: FastifyRequest): string | undefined {
  const primary = getSessionCookieName();
  return req.cookies[primary] ?? req.cookies[SESSION_COOKIE_NAME];
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser: AuthUser | null;
    realAuthUser: AuthUser | null;
    sessionId: string | null;
  }
}

export async function hydrateAuthUser(userId: string): Promise<AuthUser | null> {
  const db = getDb();
  const [userRows, dmRows, tmRows] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db
      .select({
        domainId: domainMemberships.domainId,
        domainName: domains.name,
        role: domainMemberships.role,
      })
      .from(domainMemberships)
      .innerJoin(domains, eq(domains.id, domainMemberships.domainId))
      .where(eq(domainMemberships.userId, userId)),
    db
      .select({
        teamId: teamMemberships.teamId,
        teamName: teams.name,
        domainId: teams.domainId,
        domainName: domains.name,
        role: teamMemberships.role,
      })
      .from(teamMemberships)
      .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
      .innerJoin(domains, eq(domains.id, teams.domainId))
      .where(eq(teamMemberships.userId, userId)),
  ]);
  const userRow = userRows[0];
  if (!userRow) return null;

  return {
    id: userRow.id,
    email: userRow.email,
    displayName: userRow.displayName,
    status: userRow.status as UserStatus,
    globalRole: (userRow.globalRole as GlobalRole | null) ?? null,
    isLocalAccount: userRow.isLocalAccount,
    oidcBound: Boolean(userRow.oidcSubject),
    locale: (userRow.locale as SupportedLocale) ?? 'en',
    theme: (userRow.theme as ThemeMode) ?? 'light',
    domainMemberships: dmRows.map((d) => ({
      domainId: d.domainId,
      domainName: d.domainName,
      role: d.role as DomainRole,
    })),
    teamMemberships: tmRows.map((t) => ({
      teamId: t.teamId,
      teamName: t.teamName,
      domainId: t.domainId,
      domainName: t.domainName,
      role: t.role as TeamRole,
    })),
  };
}

export async function createUserSession(
  userId: string,
  reply: FastifyReply,
  req: FastifyRequest,
): Promise<void> {
  const db = getDb();
  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(userSessions).values({
    userId,
    tokenHash,
    expiresAt,
    ipAddress: getClientIp(req),
    userAgent: req.headers['user-agent'] ?? null,
  });

  const env = getEnv();
  const isSecure = env.APP_BASE_URL.startsWith('https://');
  const cookieName = getSessionCookieName(env.APP_BASE_URL);
  reply.setCookie(cookieName, rawToken, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure,
    expires: expiresAt,
  });
}

export async function destroyUserSession(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const rawToken = readSessionCookie(req);
  if (rawToken) {
    const db = getDb();
    await db.delete(userSessions).where(eq(userSessions.tokenHash, sha256Hex(rawToken)));
  }
  const isSecure = getEnv().APP_BASE_URL.startsWith('https://');
  reply.clearCookie(HOST_SESSION_COOKIE_NAME, { path: '/', secure: isSecure });
  reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
}

export async function setSessionImpersonation(
  sessionId: string,
  targetUserId: string | null,
): Promise<void> {
  const db = getDb();
  await db
    .update(userSessions)
    .set({ impersonatedUserId: targetUserId })
    .where(eq(userSessions.id, sessionId));
}

export async function loadSessionHook(req: FastifyRequest): Promise<void> {
  req.authUser = null;
  req.realAuthUser = null;
  req.sessionId = null;

  const rawToken = readSessionCookie(req);
  if (!rawToken) return;

  const db = getDb();
  const tokenHash = sha256Hex(rawToken);
  const idleTimeoutMinutes = getEnv().SESSION_IDLE_TIMEOUT_MINUTES;
  const [session] = await db
    .select()
    .from(userSessions)
    .where(
      and(
        eq(userSessions.tokenHash, tokenHash),
        gt(userSessions.expiresAt, sql`now()`),
        idleTimeoutMinutes > 0
          ? gt(userSessions.lastSeenAt, sql`now() - make_interval(mins => ${idleTimeoutMinutes})`)
          : undefined,
      ),
    )
    .limit(1);

  if (!session) return;

  if (
    req.headers[PASSIVE_REQUEST_HEADER] !== '1' &&
    Date.now() - session.lastSeenAt.getTime() > LAST_SEEN_REFRESH_MS
  ) {
    await db
      .update(userSessions)
      .set({ lastSeenAt: sql`now()` })
      .where(eq(userSessions.id, session.id));
  }

  const realUser = await hydrateAuthUser(session.userId);
  if (!realUser || realUser.status !== 'ACTIVE') return;

  req.realAuthUser = realUser;
  req.sessionId = session.id;

  if (session.impersonatedUserId && realUser.globalRole === 'GLOBAL_ADMIN') {
    const targetUser = await hydrateAuthUser(session.impersonatedUserId);
    if (
      targetUser &&
      (targetUser.status === 'ACTIVE' || targetUser.status === 'INVITED') &&
      targetUser.id !== realUser.id
    ) {
      req.authUser = {
        ...targetUser,
        impersonatedBy: {
          id: realUser.id,
          email: realUser.email,
          displayName: realUser.displayName,
        },
      };
      return;
    }
    // Stale or ineligible impersonation target — clear automatically
    await setSessionImpersonation(session.id, null).catch(() => {});
  }

  req.authUser = realUser;
}

export async function pruneExpiredAuthState(): Promise<{
  deletedSessions: number;
  deletedOidcStates: number;
}> {
  const db = getDb();
  const now = new Date();
  const idleTimeoutMinutes = getEnv().SESSION_IDLE_TIMEOUT_MINUTES;
  const [deletedSessions, deletedOidcStates] = await Promise.all([
    db
      .delete(userSessions)
      .where(
        or(
          lte(userSessions.expiresAt, now),
          idleTimeoutMinutes > 0
            ? lte(
                userSessions.lastSeenAt,
                sql`now() - make_interval(mins => ${idleTimeoutMinutes})`,
              )
            : undefined,
        ),
      )
      .returning({ id: userSessions.id }),
    db
      .delete(oidcAuthStates)
      .where(lte(oidcAuthStates.expiresAt, now))
      .returning({ state: oidcAuthStates.state }),
  ]);
  return {
    deletedSessions: deletedSessions.length,
    deletedOidcStates: deletedOidcStates.length,
  };
}

function isAllowedOrigin(candidateUrl: string, req: FastifyRequest): boolean {
  const parsedOrigin = new URL(candidateUrl).origin;
  const envOrigin = new URL(getEnv().APP_BASE_URL).origin;
  const hostHeader = req.headers.host;
  if (parsedOrigin === envOrigin) return true;
  if (
    hostHeader &&
    (parsedOrigin === `http://${hostHeader}` || parsedOrigin === `https://${hostHeader}`)
  ) {
    return true;
  }
  return false;
}

export function verifyCsrfOrigin(req: FastifyRequest, reply: FastifyReply): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const secFetchSite = req.headers['sec-fetch-site'];
  if (secFetchSite === 'cross-site') {
    reply.code(403).send({ error: 'CSRF cross-site request blocked' });
    return false;
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      if (isAllowedOrigin(origin, req)) return true;
    } catch {
      // fall through to 403
    }
    reply.code(403).send({ error: 'CSRF origin check failed' });
    return false;
  }

  const referer = req.headers.referer;
  if (referer) {
    try {
      if (isAllowedOrigin(referer, req)) return true;
    } catch {
      // fall through to 403
    }
    reply.code(403).send({ error: 'CSRF referer check failed' });
    return false;
  }

  return true; // Non-browser API clients without Origin/Referer/cross-site Fetch Metadata
}

export function requireAuth(req: FastifyRequest, reply: FastifyReply): AuthUser | null {
  if (!req.authUser) {
    reply.code(401).send({ error: 'Authentication required' });
    return null;
  }
  return req.authUser;
}

export function requireGlobalAdmin(req: FastifyRequest, reply: FastifyReply): AuthUser | null {
  const user = requireAuth(req, reply);
  if (!user) return null;
  if (!canAccessAdminSettings(user)) {
    reply.code(403).send({ error: 'Global Administrator role required' });
    return null;
  }
  return user;
}

export function requireDomainManager(
  req: FastifyRequest,
  reply: FastifyReply,
  domainId: string,
): AuthUser | null {
  const user = requireAuth(req, reply);
  if (!user) return null;
  if (!canManageDomainApps(user, domainId)) {
    reply.code(403).send({ error: 'Domain Manager role required' });
    return null;
  }
  return user;
}

export function requireDomainManagementGlobal(
  req: FastifyRequest,
  reply: FastifyReply,
): AuthUser | null {
  const user = requireAuth(req, reply);
  if (!user) return null;
  if (!canManageDomains(user)) {
    reply.code(403).send({ error: 'Global Administrator role required' });
    return null;
  }
  return user;
}

export function requireGlobalAppAssigner(
  req: FastifyRequest,
  reply: FastifyReply,
): AuthUser | null {
  const user = requireAuth(req, reply);
  if (!user) return null;
  if (!canAssignAppsGlobally(user)) {
    reply.code(403).send({ error: 'Global Editor or Administrator role required' });
    return null;
  }
  return user;
}

export function requireTeamManager(
  req: FastifyRequest,
  reply: FastifyReply,
  teamId: string,
  domainId?: string,
): AuthUser | null {
  const user = requireAuth(req, reply);
  if (!user) return null;
  if (!canManageTeamMembers(user, teamId, domainId)) {
    reply.code(403).send({ error: 'Team Manager or Domain Manager role required' });
    return null;
  }
  return user;
}
