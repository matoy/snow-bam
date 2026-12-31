import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@snow-bam/shared';
import type * as ApplicationCatalogService from '../../services/application-catalog.service.js';

const requireAuthMock = vi.fn();
const loadScopedContextMock = vi.fn();
const computeHealthBatchMock = vi.fn();

vi.mock('../../security/auth.js', () => ({
  requireAuth: (...args: unknown[]) => requireAuthMock(...args),
}));
vi.mock('../../services/application-catalog.service.js', async () => {
  const actual = await vi.importActual<typeof ApplicationCatalogService>(
    '../../services/application-catalog.service.js',
  );
  return {
    ...actual,
    loadScopedApplicationContext: (...args: unknown[]) => loadScopedContextMock(...args),
  };
});
vi.mock('../../services/diagram.service.js', () => ({
  computeEnvironmentsHealthBatch: (...args: unknown[]) => computeHealthBatchMock(...args),
}));

const { applicationsCatalogRoutes } = await import('./catalog.routes.js');

const readerUser = {
  id: '00000000-0000-0000-0000-000000000002',
  email: 'reader@example.com',
  displayName: 'Reader',
  status: 'ACTIVE',
  globalRole: 'GLOBAL_READER',
  isLocalAccount: false,
  oidcBound: true,
  locale: 'en',
  theme: 'light',
  domainMemberships: [],
  teamMemberships: [],
} satisfies AuthUser;

function makeAppRow(n: number) {
  return {
    id: `00000000-0000-4000-8000-00000000000${n}`,
    sysId: `app-${n}`,
    name: `App ${n}`,
    description: null,
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: null,
    ownedByEmail: null,
    itApplicationOwner: null,
    managedByGroup: null,
    supportGroup: null,
    snowDeepLink: null,
    kind: 'business_app',
    environmentName: null,
    attributes: {},
    lastSyncedAt: new Date('2026-12-30T00:00:00.000Z'),
  };
}

describe('applicationsCatalogRoutes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAuthMock.mockReturnValue(readerUser);
    computeHealthBatchMock.mockResolvedValue(new Map());
  });

  it('rejects invalid filter query parameters with HTTP 400', async () => {
    const app = Fastify();
    await app.register(applicationsCatalogRoutes);
    await app.ready();

    const badDomain = await app.inject({
      method: 'GET',
      url: '/api/v1/applications?domainId=not-a-uuid',
    });
    expect(badDomain.statusCode).toBe(400);

    const badPage = await app.inject({
      method: 'GET',
      url: '/api/v1/applications?page=0',
    });
    expect(badPage.statusCode).toBe(400);
    await app.close();
  });

  it('paginates applications when page and pageSize are provided', async () => {
    loadScopedContextMock.mockResolvedValue({
      snowCfg: {
        fields: { itDomain: 'u_it_domain', businessCriticality: 'u_business_criticality' },
      },
      domainRows: [],
      teamRows: [],
      domainById: new Map(),
      teamById: new Map(),
      readableApps: [1, 2, 3].map((n) => ({
        row: makeAppRow(n),
        assignedDomainIds: [],
        assignedTeamIds: [],
        teamDomainIds: [],
        scope: { domainIds: [], teamIds: [], teamDomainIds: [] },
        envItems: [],
        isFallbackAppEnv: true,
      })),
    });

    const app = Fastify();
    await app.register(applicationsCatalogRoutes);
    await app.ready();

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications?page=2&pageSize=2',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(3);
    expect(body.applications).toHaveLength(1);
    expect(body.applications[0].name).toBe('App 3');
    expect(body.pagination).toEqual({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
    await app.close();
  });
});
