import type { FastifyInstance, InjectOptions } from 'fastify';
import { resetEnvCache } from '../config.js';
import { buildApp } from '../app.js';
import { closeDb, getDb } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { rateLimitCounters, users } from '../db/schema.js';
import { hashPassword } from '../security/crypto.js';
import { syncCatalogAndGraphs, syncCentreonCache } from '../services/sync.service.js';

export const TEST_PASSWORD = 'TestPassword123!';
export const ADMIN = { email: 'admin@example.com', password: 'AdminPassword123!' };

/** Real application on the test database, filled from the mock connectors. */
export async function startTestApp(): Promise<FastifyInstance> {
  process.env.APP_BASE_URL = 'http://localhost:8080';
  process.env.DEFAULT_CONNECTOR_MODE = 'mock';
  process.env.SERVE_STATIC = 'false';
  process.env.LOG_LEVEL = 'silent';
  resetEnvCache();
  await runMigrations();
  await syncCatalogAndGraphs(true);
  await syncCentreonCache();
  await getDb().delete(rateLimitCounters);
  const app = await buildApp();
  await app.ready();
  return app;
}

export async function stopTestApp(app: FastifyInstance | undefined): Promise<void> {
  await getDb().delete(rateLimitCounters);
  await app?.close();
  await closeDb();
}

export async function createLocalUser(
  email: string,
  globalRole: 'GLOBAL_ADMIN' | 'GLOBAL_EDITOR' | 'GLOBAL_READER' | null = null,
): Promise<string> {
  const [user] = await getDb()
    .insert(users)
    .values({
      email,
      displayName: email,
      status: 'ACTIVE',
      isLocalAccount: true,
      passwordHash: await hashPassword(TEST_PASSWORD),
      globalRole,
    })
    .returning({ id: users.id });
  if (!user) throw new Error(`Could not create ${email}`);
  return user.id;
}

/** Signs in and returns a function sending authenticated requests. */
export async function signIn(app: FastifyInstance, email: string, password = TEST_PASSWORD) {
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password },
  });
  if (login.statusCode !== 200) throw new Error(`Sign-in failed for ${email}: ${login.body}`);
  const cookie = login.cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
  return (method: InjectOptions['method'] & string, url: string, payload?: object) =>
    app.inject({
      method: method as 'GET',
      url,
      headers: { cookie },
      ...(payload ? { payload } : {}),
    });
}

export type ApiCall = Awaited<ReturnType<typeof signIn>>;
