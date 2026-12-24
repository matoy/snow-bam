import type { FastifyInstance } from 'fastify';
import { and, eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '../db/client.js';
import { auditLogs, cmdbItems, domains, users } from '../db/schema.js';
import {
  ADMIN,
  TEST_PASSWORD,
  createLocalUser,
  signIn,
  startTestApp,
  stopTestApp,
  type ApiCall,
} from '../test/app.js';

describe.skipIf(!process.env.DATABASE_URL)('governance routes', () => {
  let app: FastifyInstance;
  let admin: ApiCall;
  let adminId = '';
  let appItemId = '';
  const createdDomains: string[] = [];

  beforeAll(async () => {
    app = await startTestApp();
    admin = await signIn(app, ADMIN.email, ADMIN.password);
    adminId = (await admin('GET', '/api/v1/auth/me')).json().user.id;
    const [item] = await getDb()
      .select({ id: cmdbItems.id })
      .from(cmdbItems)
      .where(eq(cmdbItems.sysId, 'ba-ecommerce-001'));
    appItemId = item!.id;
  });

  afterAll(async () => {
    const db = getDb();
    if (createdDomains.length) await db.delete(domains).where(inArray(domains.id, createdDomains));
    await db.delete(users).where(like(users.email, 'gov-%@example.com'));
    await stopTestApp(app);
  });

  async function createDomain(name: string): Promise<string> {
    const res = await admin('POST', '/api/v1/governance/domains', { name });
    expect(res.statusCode).toBe(201);
    createdDomains.push(res.json().id);
    return res.json().id;
  }

  it('signs a disabled user out at once and refuses to add them until reactivated', async () => {
    const userId = await createLocalUser('gov-disabled@example.com', 'GLOBAL_READER');
    const user = await signIn(app, 'gov-disabled@example.com');
    expect((await user('GET', '/api/v1/applications')).statusCode).toBe(200);

    const url = `/api/v1/governance/users/${userId}/status`;
    expect((await admin('PATCH', url, { status: 'DISABLED' })).json().status).toBe('DISABLED');
    expect((await user('GET', '/api/v1/applications')).statusCode).toBe(401);
    await expect(signIn(app, 'gov-disabled@example.com')).rejects.toThrow('Sign-in failed');

    const domainId = await createDomain('Gov disabled');
    const add = await admin('POST', `/api/v1/governance/domains/${domainId}/members`, {
      email: 'gov-disabled@example.com',
      role: 'DOMAIN_VIEWER',
    });
    expect(add.statusCode).toBe(400);

    expect((await admin('PATCH', url, { status: 'ACTIVE' })).json().status).toBe('ACTIVE');
    await signIn(app, 'gov-disabled@example.com', TEST_PASSWORD);
  });

  it('returns a reactivated user who never signed in to the invited state', async () => {
    const invite = await admin('POST', '/api/v1/governance/users/invite', {
      email: 'Gov-Invited@Example.com',
      globalRole: 'GLOBAL_READER',
    });
    const { id, email } = invite.json().user;
    expect(email).toBe('gov-invited@example.com');
    const url = `/api/v1/governance/users/${id}/status`;
    await admin('PATCH', url, { status: 'DISABLED' });
    expect((await admin('PATCH', url, { status: 'ACTIVE' })).json().status).toBe('INVITED');
  });

  it('protects the signed-in administrator and keeps an audit trail of deletions', async () => {
    const self = `/api/v1/governance/users/${adminId}`;
    expect((await admin('PATCH', `${self}/status`, { status: 'DISABLED' })).statusCode).toBe(400);
    expect((await admin('DELETE', self)).statusCode).toBe(400);

    const userId = await createLocalUser('gov-deleted@example.com');
    const url = `/api/v1/governance/users/${userId}`;
    expect((await admin('PUT', `${url}/global-role`, { globalRole: 'NOPE' })).statusCode).toBe(400);
    expect((await admin('DELETE', url)).statusCode).toBe(200);
    expect((await admin('DELETE', url)).statusCode).toBe(404);
    const [entry] = await getDb().select().from(auditLogs).where(eq(auditLogs.targetId, userId));
    expect(entry).toMatchObject({
      action: 'governance.user_deleted',
      metadata: { email: 'gov-deleted@example.com' },
    });
  });

  it('never demotes the last active Global Administrator', async () => {
    const db = getDb();
    const others = (
      await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.status, 'ACTIVE'), eq(users.globalRole, 'GLOBAL_ADMIN')))
    )
      .map(({ id }) => id)
      .filter((id) => id !== adminId);
    if (others.length) {
      await db.update(users).set({ status: 'DISABLED' }).where(inArray(users.id, others));
    }
    try {
      const self = `/api/v1/governance/users/${adminId}/global-role`;
      expect((await admin('PUT', self, { globalRole: 'GLOBAL_READER' })).statusCode).toBe(400);
      expect((await admin('PUT', self, { globalRole: 'GLOBAL_ADMIN' })).statusCode).toBe(200);

      const peerId = await createLocalUser('gov-peer-admin@example.com');
      const peer = `/api/v1/governance/users/${peerId}/global-role`;
      await admin('PUT', peer, { globalRole: 'GLOBAL_ADMIN' });
      expect((await admin('PUT', peer, { globalRole: null })).statusCode).toBe(200);
      expect(
        (await admin('PUT', '/api/v1/governance/users/missing/global-role', { globalRole: null }))
          .statusCode,
      ).toBe(400);
      expect(
        (
          await admin('PUT', `/api/v1/governance/users/${crypto.randomUUID()}/global-role`, {
            globalRole: null,
          })
        ).statusCode,
      ).toBe(404);
    } finally {
      if (others.length) {
        await db.update(users).set({ status: 'ACTIVE' }).where(inArray(users.id, others));
      }
    }
  });

  it('lets a domain manager run its teams but not promote managers or touch other domains', async () => {
    const domainId = await createDomain('Gov managed');
    const otherId = await createDomain('Gov other');
    await createLocalUser('gov-manager@example.com');
    await admin('POST', `/api/v1/governance/domains/${domainId}/members`, {
      email: 'gov-manager@example.com',
      role: 'DOMAIN_MANAGER',
    });
    const manager = await signIn(app, 'gov-manager@example.com');

    const promote = await manager('POST', `/api/v1/governance/domains/${domainId}/members`, {
      email: 'gov-new@example.com',
      role: 'DOMAIN_MANAGER',
    });
    expect(promote.statusCode).toBe(403);
    const elsewhere = await manager('POST', `/api/v1/governance/domains/${otherId}/teams`, {
      name: 'Intruders',
    });
    expect(elsewhere.statusCode).toBe(403);

    const team = await manager('POST', `/api/v1/governance/domains/${domainId}/teams`, {
      name: 'Web',
    });
    expect(team.statusCode).toBe(201);
    const teamUrl = `/api/v1/governance/teams/${team.json().id}`;
    await manager('POST', `/api/v1/governance/domains/${domainId}/teams`, { name: 'Data' });
    expect((await manager('PATCH', teamUrl, { name: 'Data' })).statusCode).toBe(409);

    // Assigning an application to a team also makes it visible in the parent domain
    expect((await manager('POST', `${teamUrl}/apps`, { appItemId })).statusCode).toBe(200);
    const editor = await manager('POST', `${teamUrl}/members`, {
      email: 'gov-editor@example.com',
      role: 'TEAM_EDITOR',
    });
    expect(editor.json().user.status).toBe('INVITED');
    const detail = (await admin('GET', `/api/v1/applications/${appItemId}`)).json();
    expect(detail.assignedDomains).toContainEqual({ id: domainId, name: 'Gov managed' });
    expect(detail.assignedTeams).toContainEqual({ id: team.json().id, name: 'Web', domainId });

    await manager('DELETE', `${teamUrl}/members/${editor.json().user.id}`);
    await manager('DELETE', `${teamUrl}/apps/${appItemId}`);
    await manager('DELETE', `/api/v1/governance/domains/${domainId}/apps/${appItemId}`);
    const after = (await admin('GET', `/api/v1/applications/${appItemId}`)).json();
    expect(after.assignedTeams).not.toContainEqual(expect.objectContaining({ id: team.json().id }));
    expect((await manager('DELETE', teamUrl)).statusCode).toBe(200);
    expect((await manager('PATCH', teamUrl, { name: 'Gone' })).statusCode).toBe(404);
  });

  it('assigns the applications matching the ServiceNow domain and group filters', async () => {
    const domainId = await createDomain('Gov filters');
    const domainUrl = `/api/v1/governance/domains/${domainId}`;
    expect((await admin('POST', `${domainUrl}/sync-apps-from-filter`)).statusCode).toBe(400);
    await admin('PATCH', domainUrl, { snowItDomainFilter: 'digital' });
    const synced = (await admin('POST', `${domainUrl}/sync-apps-from-filter`)).json();
    expect(synced.matchedCount).toBeGreaterThan(0);
    const again = (await admin('POST', `${domainUrl}/sync-apps-from-filter`)).json();
    expect(again).toMatchObject({ matchedCount: synced.matchedCount, addedCount: 0 });

    const detail = (await admin('GET', `/api/v1/applications/${appItemId}`)).json();
    const team = await admin('POST', `${domainUrl}/teams`, {
      name: 'Filtered',
      snowManagedByGroupFilters: [detail.managedByGroup.toUpperCase()],
    });
    const teamSync = await admin(
      'POST',
      `/api/v1/governance/teams/${team.json().id}/sync-apps-from-filter`,
    );
    expect(teamSync.json().addedCount).toBeGreaterThan(0);
  });
});
