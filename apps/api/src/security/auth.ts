import type { FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, gt, sql } from 'drizzle-orm';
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
  teamMemberships,
  teams,
  userSessions,
  users,
} from '../db/schema.js';
import { generateOpaqueToken, sha256Hex } from './crypto.js';
import { getEnv } from '../config.js';

export const SESSION_COOKIE_NAME = 'snow_bam_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000 * 7; // 7 days

declare module 'fastify' {
  interface FastifyRequest {
    authUser: AuthUser | null;
    realAuthUser: AuthUser | null;
    sessionId: string | null;
  }
}

export async function hydrateAuthUser(userId: string): Promise<AuthUser | null> {
  const db = getDb();
  const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!userRow) return null;

  const dmRows = await db
    .select({
      domainId: domainMemberships.domainId,
      domainName: domains.name,
      role: domainMemberships.role,
    })
    .from(domainMemberships)
    .innerJoin(domains, eq(domains.id, domainMemberships.domainId))
    .where(eq(domainMemberships.userId, userId));

  const tmRows = await db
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
    .where(eq(teamMemberships.userId, userId));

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
    ipAddress: req.ip ?? null,
    userAgent: req.headers['user-agent'] ?? null,
  });

  const env = getEnv();
  const isSecure = env.APP_BASE_URL.startsWith('https://');
  reply.setCookie(SESSION_COOKIE_NAME, rawToken, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure,
    expires: expiresAt,
  });
}

export async function destroyUserSession(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const rawToken = req.cookies[SESSION_COOKIE_NAME];
  if (rawToken) {
    const db = getDb();
    await db.delete(userSessions).where(eq(userSessions.tokenHash, sha256Hex(rawToken)));
  }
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

  const rawToken = req.cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return;

  const db = getDb();
  const tokenHash = sha256Hex(rawToken);
  const [session] = await db
    .select()
    .from(userSessions)
    .where(and(eq(userSessions.tokenHash, tokenHash), gt(userSessions.expiresAt, sql`now()`)))
    .limit(1);

  if (!session) return;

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

export function verifyCsrfOrigin(req: FastifyRequest, reply: FastifyReply): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser API clients / same-origin form posts without Origin

  try {
    const reqOrigin = new URL(origin).origin;
    const envOrigin = new URL(getEnv().APP_BASE_URL).origin;
    const hostHeader = req.headers.host;
    if (reqOrigin === envOrigin) return true;
    if (hostHeader && (origin === `http://${hostHeader}` || origin === `https://${hostHeader}`)) {
      return true;
    }
  } catch {
    // fall through to 403
  }

  reply.code(403).send({ error: 'CSRF origin check failed' });
  return false;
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
