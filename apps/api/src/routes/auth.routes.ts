import type { FastifyInstance } from 'fastify';
import { asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { SupportedLocaleSchema, ThemeModeSchema } from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import { users } from '../db/schema.js';
import { verifyPassword, verifyPasswordForMissingAccount } from '../security/crypto.js';
import {
  createUserSession,
  destroyUserSession,
  hydrateAuthUser,
  requireAuth,
  setSessionImpersonation,
} from '../security/auth.js';
import {
  buildOidcAuthorizationUrl,
  handleOidcCallback,
  sanitizeRedirectPath,
} from '../security/oidc.js';
import { SETTING_KEYS, getOidcConfig, getSecret } from '../services/settings.service.js';
import { recordAudit } from '../services/audit.service.js';
import { getEnv } from '../config.js';

export const LocalLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const PreferencesSchema = z.object({
  locale: SupportedLocaleSchema.optional(),
  theme: ThemeModeSchema.optional(),
});

export const ImpersonateSchema = z.object({ userId: z.string().uuid() });

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/auth/providers', async () => {
    const oidc = await getOidcConfig();
    const oidcSecret = await getSecret(SETTING_KEYS.secretOidcClientSecret);
    return {
      oidcEnabled: oidc.enabled && Boolean(oidc.clientId) && Boolean(oidcSecret),
      breakGlassLocalEnabled: oidc.breakGlassLocalEnabled,
    };
  });

  app.get('/api/v1/auth/me', async (req) => {
    return { user: req.authUser };
  });

  app.post(
    '/api/v1/auth/login',
    { config: { rateLimit: { max: 25, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const oidc = await getOidcConfig();
      if (!oidc.breakGlassLocalEnabled) {
        return reply.code(403).send({ error: 'Local break-glass login is disabled' });
      }

      const parsed = LocalLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid credentials payload' });
      }

      const email = parsed.data.email.trim().toLowerCase();
      const db = getDb();
      const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      const passwordOk =
        row?.isLocalAccount && row.passwordHash
          ? await verifyPassword(parsed.data.password, row.passwordHash)
          : await verifyPasswordForMissingAccount(parsed.data.password);

      if (!row || !passwordOk || row.status !== 'ACTIVE') {
        return reply.code(401).send({ error: 'Invalid email or password' });
      }

      await db
        .update(users)
        .set({ lastLoginAt: new Date(), updatedAt: new Date() })
        .where(eq(users.id, row.id));

      await createUserSession(row.id, reply, req);
      const hydrated = await hydrateAuthUser(row.id);

      await recordAudit({
        actor: hydrated,
        action: 'auth.local_login',
        targetType: 'user',
        targetId: row.id,
      });

      return { user: hydrated };
    },
  );

  app.post('/api/v1/auth/logout', async (req, reply) => {
    await destroyUserSession(req, reply);
    return { ok: true };
  });

  app.patch('/api/v1/auth/preferences', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;

    // Never overwrite the impersonated user's saved preferences
    if (user.impersonatedBy) {
      return { user };
    }

    const parsed = PreferencesSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid preferences payload' });
    }

    const db = getDb();
    await db
      .update(users)
      .set({
        ...(parsed.data.locale ? { locale: parsed.data.locale } : {}),
        ...(parsed.data.theme ? { theme: parsed.data.theme } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    return { user: await hydrateAuthUser(user.id) };
  });

  // Global Admin impersonation (checks realAuthUser so impersonated sessions can still switch/stop)
  app.get('/api/v1/auth/impersonate/candidates', async (req, reply) => {
    const realUser = req.realAuthUser;
    if (!realUser) return reply.code(401).send({ error: 'Authentication required' });
    if (realUser.globalRole !== 'GLOBAL_ADMIN' || realUser.status !== 'ACTIVE') {
      return reply.code(403).send({ error: 'Global Administrator role required' });
    }

    const db = getDb();
    const rows = await db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        status: users.status,
        globalRole: users.globalRole,
      })
      .from(users)
      .where(inArray(users.status, ['ACTIVE', 'INVITED']))
      .orderBy(asc(users.email));

    return {
      users: rows.filter((u) => u.id !== realUser.id),
    };
  });

  app.post(
    '/api/v1/auth/impersonate',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const realUser = req.realAuthUser;
      if (!realUser || !req.sessionId) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (realUser.globalRole !== 'GLOBAL_ADMIN' || realUser.status !== 'ACTIVE') {
        return reply.code(403).send({ error: 'Global Administrator role required' });
      }

      const parsed = ImpersonateSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid target user ID' });
      }
      if (parsed.data.userId === realUser.id) {
        return reply.code(400).send({ error: 'Cannot impersonate your own account' });
      }

      const targetUser = await hydrateAuthUser(parsed.data.userId);
      if (!targetUser) {
        return reply.code(404).send({ error: 'Target user not found' });
      }
      if (targetUser.status !== 'ACTIVE' && targetUser.status !== 'INVITED') {
        return reply.code(400).send({ error: 'Cannot impersonate a disabled account' });
      }

      await setSessionImpersonation(req.sessionId, targetUser.id);
      await recordAudit({
        actor: realUser,
        action: 'auth.impersonation_started',
        targetType: 'user',
        targetId: targetUser.id,
        metadata: {
          impersonatedBy: realUser.email,
          impersonatedAs: targetUser.email,
          targetStatus: targetUser.status,
        },
      });

      return {
        user: {
          ...targetUser,
          impersonatedBy: {
            id: realUser.id,
            email: realUser.email,
            displayName: realUser.displayName,
          },
        },
      };
    },
  );

  app.post(
    '/api/v1/auth/impersonate/stop',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const realUser = req.realAuthUser;
      if (!realUser || !req.sessionId) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const previousTarget = req.authUser?.impersonatedBy ? req.authUser : null;
      await setSessionImpersonation(req.sessionId, null);

      if (previousTarget) {
        await recordAudit({
          actor: realUser,
          action: 'auth.impersonation_stopped',
          targetType: 'user',
          targetId: previousTarget.id,
          metadata: {
            impersonatedBy: realUser.email,
            impersonatedAs: previousTarget.email,
          },
        });
      }

      return { user: realUser };
    },
  );

  app.get('/api/v1/auth/oidc/login', async (req, reply) => {
    const oidc = await getOidcConfig();
    const secret = await getSecret(SETTING_KEYS.secretOidcClientSecret);
    if (!oidc.enabled || !oidc.clientId || !secret) {
      return reply.code(400).send({ error: 'Entra ID OIDC is not configured or enabled' });
    }

    const query = req.query as { redirect?: unknown };
    const authUrl = await buildOidcAuthorizationUrl(oidc, secret, query.redirect);
    return reply.redirect(authUrl);
  });

  app.get('/api/v1/auth/oidc/callback', async (req, reply) => {
    const oidc = await getOidcConfig();
    const secret = await getSecret(SETTING_KEYS.secretOidcClientSecret);
    if (!oidc.enabled || !oidc.clientId || !secret) {
      return reply.redirect('/login?error=oidc_disabled');
    }

    try {
      const base = new URL(getEnv().APP_BASE_URL);
      const currentUrl = new URL(req.url, base.origin);
      const result = await handleOidcCallback(oidc, secret, currentUrl);
      await createUserSession(result.userId, reply, req);
      const user = await hydrateAuthUser(result.userId);
      await recordAudit({
        actor: user,
        action: 'auth.oidc_login',
        targetType: 'user',
        targetId: result.userId,
      });
      return reply.redirect(sanitizeRedirectPath(result.redirectTo));
    } catch (err) {
      req.log.error({ err }, 'OIDC callback error');
      return reply.redirect('/login?error=oidc_failed');
    }
  });
}
