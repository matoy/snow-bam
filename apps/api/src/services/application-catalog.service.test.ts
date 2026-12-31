import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@snow-bam/shared';

const getDbMock = vi.fn();
const getServiceNowConfigMock = vi.fn();

vi.mock('../db/client.js', () => ({
  getDb: () => getDbMock(),
}));
vi.mock('./settings.service.js', () => ({
  getServiceNowConfig: () => getServiceNowConfigMock(),
}));

const { cmdbItems, cmdbRelations, domainApplications, domains, teamApplications, teams } =
  await import('../db/schema.js');
const { hasGlobalApplicationRead, loadScopedApplicationContext } =
  await import('./application-catalog.service.js');

const DOMAIN_A = '10000000-0000-4000-8000-000000000001';
const DOMAIN_B = '10000000-0000-4000-8000-000000000002';
const TEAM_A = '20000000-0000-4000-8000-000000000001';
const TEAM_B = '20000000-0000-4000-8000-000000000002';
const APP_DIRECT = '30000000-0000-4000-8000-000000000001';
const APP_VIA_TEAM = '30000000-0000-4000-8000-000000000002';
const APP_OTHER_DOMAIN = '30000000-0000-4000-8000-000000000003';
const ADMIN_ID = '90000000-0000-4000-8000-000000000001';

const defaultSnowCfg = {
  fields: { itDomain: 'u_it_domain', businessCriticality: 'u_business_criticality' },
  relations: {
    appToService: 'Instantiates::Instance of',
    serviceToInfra: 'Depends on::Used by',
    dataInterface: 'Receives data from::Sends data to',
  },
};

const domainRows = [
  { id: DOMAIN_A, name: 'Domain A' },
  { id: DOMAIN_B, name: 'Domain B' },
];
const teamRows = [
  { id: TEAM_A, domainId: DOMAIN_A, name: 'Team A' },
  { id: TEAM_B, domainId: DOMAIN_B, name: 'Team B' },
];
const domAppRows = [
  { domainId: DOMAIN_A, appItemId: APP_DIRECT },
  { domainId: DOMAIN_B, appItemId: APP_OTHER_DOMAIN },
];
const teamAppRows = [
  { teamId: TEAM_A, appItemId: APP_VIA_TEAM },
  { teamId: TEAM_B, appItemId: APP_OTHER_DOMAIN },
];
const appRows = [
  {
    id: APP_DIRECT,
    sysId: 'ba-direct',
    name: 'App Direct',
    kind: 'business_app',
    operationalStatus: 'Operational',
    attributes: {},
  },
  {
    id: APP_VIA_TEAM,
    sysId: 'ba-team',
    name: 'App Via Team',
    kind: 'business_app',
    operationalStatus: 'Operational',
    attributes: {},
  },
  {
    id: APP_OTHER_DOMAIN,
    sysId: 'ba-other',
    name: 'App Other',
    kind: 'business_app',
    operationalStatus: 'Operational',
    attributes: {},
  },
];

function createFakeDb(expectedAllowedIds: string[]) {
  let cmdbItemsSelectCount = 0;
  return {
    select: (projection?: Record<string, unknown>) => ({
      from: (table: unknown) => {
        if (table === domains) {
          return { orderBy: async () => domainRows };
        }
        if (table === teams) {
          return { orderBy: async () => teamRows };
        }
        if (table === domainApplications) {
          return {
            where: async () => {
              if (projection && 'appItemId' in projection) {
                return domAppRows.filter((r) => r.domainId === DOMAIN_A);
              }
              return domAppRows.filter((r) => expectedAllowedIds.includes(r.appItemId));
            },
          };
        }
        if (table === teamApplications) {
          return {
            where: async () => {
              if (projection && 'appItemId' in projection) {
                return teamAppRows.filter((r) => r.teamId === TEAM_A);
              }
              return teamAppRows.filter((r) => expectedAllowedIds.includes(r.appItemId));
            },
          };
        }
        if (table === cmdbItems) {
          cmdbItemsSelectCount += 1;
          const isAppQuery = cmdbItemsSelectCount === 1;
          return {
            where: async () =>
              isAppQuery ? appRows.filter((a) => expectedAllowedIds.includes(a.id)) : [],
          };
        }
        if (table === cmdbRelations) {
          return { where: async () => [] };
        }
        throw new Error('Unexpected table in fake db');
      },
    }),
  };
}

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: '40000000-0000-4000-8000-000000000001',
    email: 'viewer@example.com',
    displayName: 'Domain Viewer',
    status: 'ACTIVE',
    globalRole: null,
    isLocalAccount: false,
    oidcBound: true,
    locale: 'en',
    theme: 'light',
    domainMemberships: [{ domainId: DOMAIN_A, domainName: 'Domain A', role: 'DOMAIN_VIEWER' }],
    teamMemberships: [],
    ...overrides,
  };
}

describe('application-catalog.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getServiceNowConfigMock.mockResolvedValue(defaultSnowCfg);
  });

  describe('hasGlobalApplicationRead', () => {
    it('returns true for ACTIVE global roles and impersonated INVITED global roles', () => {
      expect(
        hasGlobalApplicationRead(makeUser({ globalRole: 'GLOBAL_READER', status: 'ACTIVE' })),
      ).toBe(true);
      expect(
        hasGlobalApplicationRead(makeUser({ globalRole: 'GLOBAL_EDITOR', status: 'ACTIVE' })),
      ).toBe(true);
      expect(
        hasGlobalApplicationRead(
          makeUser({
            globalRole: 'GLOBAL_ADMIN',
            status: 'INVITED',
            impersonatedBy: { id: ADMIN_ID, email: 'admin@example.com', displayName: 'Admin' },
          }),
        ),
      ).toBe(true);
    });

    it('returns false for non-impersonated INVITED, DISABLED, or domain-scoped users', () => {
      expect(
        hasGlobalApplicationRead(makeUser({ globalRole: 'GLOBAL_READER', status: 'INVITED' })),
      ).toBe(false);
      expect(
        hasGlobalApplicationRead(makeUser({ globalRole: 'GLOBAL_ADMIN', status: 'DISABLED' })),
      ).toBe(false);
      expect(hasGlobalApplicationRead(makeUser({ globalRole: null, status: 'ACTIVE' }))).toBe(
        false,
      );
    });
  });

  describe('loadScopedApplicationContext', () => {
    it('returns direct and team-inherited domain apps for an ACTIVE DOMAIN_VIEWER', async () => {
      getDbMock.mockReturnValue(createFakeDb([APP_DIRECT, APP_VIA_TEAM]));

      const ctx = await loadScopedApplicationContext(makeUser({ status: 'ACTIVE' }));

      expect(ctx.readableApps.map((a) => a.row.id).sort()).toEqual(
        [APP_DIRECT, APP_VIA_TEAM].sort(),
      );
    });

    it('returns direct and team-inherited domain apps for an impersonated INVITED DOMAIN_VIEWER', async () => {
      getDbMock.mockReturnValue(createFakeDb([APP_DIRECT, APP_VIA_TEAM]));

      const ctx = await loadScopedApplicationContext(
        makeUser({
          status: 'INVITED',
          impersonatedBy: { id: ADMIN_ID, email: 'admin@example.com', displayName: 'Admin' },
        }),
      );

      expect(ctx.readableApps.map((a) => a.row.id).sort()).toEqual(
        [APP_DIRECT, APP_VIA_TEAM].sort(),
      );
    });

    it('returns empty readableApps for non-impersonated INVITED and DISABLED users', async () => {
      getDbMock.mockReturnValue(createFakeDb([APP_DIRECT, APP_VIA_TEAM]));

      const invitedCtx = await loadScopedApplicationContext(makeUser({ status: 'INVITED' }));
      expect(invitedCtx.readableApps).toEqual([]);

      const disabledCtx = await loadScopedApplicationContext(makeUser({ status: 'DISABLED' }));
      expect(disabledCtx.readableApps).toEqual([]);
    });
  });
});
