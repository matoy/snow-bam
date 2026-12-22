import { describe, expect, it } from 'vitest';
import {
  canAccessAdminSettings,
  canAccessGovernancePage,
  canAssignAppsGlobally,
  canEditApp,
  canEditTeam,
  canInitiateDowntime,
  canManageDomainApps,
  canManageDomains,
  canManageTeamMembers,
  canReadApp,
  canReadDomain,
  canReadTeam,
  canUseManualDowntimeWindow,
  requiresOwnerCoordinationSafeguard,
  type AppScope,
  type AuthUser,
} from './permissions.js';

const DOMAIN_A = '11111111-1111-4111-8111-111111111111';
const DOMAIN_B = '22222222-2222-4222-8222-222222222222';
const TEAM_A1 = '33333333-3333-4333-8333-333333333333';
const TEAM_A2 = '44444444-4444-4444-8444-444444444444';
const TEAM_B1 = '55555555-5555-4555-8555-555555555555';

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    email: 'user@example.com',
    displayName: 'Test User',
    status: 'ACTIVE',
    globalRole: null,
    isLocalAccount: false,
    oidcBound: true,
    locale: 'en',
    theme: 'light',
    domainMemberships: [],
    teamMemberships: [],
    ...overrides,
  };
}

const APP_A1: AppScope = { domainIds: [DOMAIN_A], teamIds: [TEAM_A1], teamDomainIds: [DOMAIN_A] };
const APP_A2: AppScope = { domainIds: [DOMAIN_A], teamIds: [TEAM_A2], teamDomainIds: [DOMAIN_A] };
const APP_DOMAIN_ONLY: AppScope = { domainIds: [DOMAIN_A], teamIds: [], teamDomainIds: [] };
const APP_B1: AppScope = { domainIds: [DOMAIN_B], teamIds: [TEAM_B1], teamDomainIds: [DOMAIN_B] };

describe('RBAC permissions (8 orthogonal roles, multi-domain, multi-team)', () => {
  it('enforces GLOBAL_ADMIN full permissions', () => {
    const admin = makeUser({ globalRole: 'GLOBAL_ADMIN' });
    expect(canAccessAdminSettings(admin)).toBe(true);
    expect(canManageDomains(admin)).toBe(true);
    expect(canAssignAppsGlobally(admin)).toBe(true);
    expect(canReadApp(admin, APP_B1)).toBe(true);
    expect(canEditApp(admin, APP_B1)).toBe(true);
    expect(canManageTeamMembers(admin, TEAM_B1, DOMAIN_B)).toBe(true);
    expect(requiresOwnerCoordinationSafeguard(admin, APP_B1)).toBe(false);
    expect(canUseManualDowntimeWindow(admin, APP_B1, false)).toBe(true);
    expect(canUseManualDowntimeWindow(admin, APP_B1, true)).toBe(false);
  });

  it('enforces GLOBAL_EDITOR can edit & assign apps globally but not admin settings', () => {
    const editor = makeUser({ globalRole: 'GLOBAL_EDITOR' });
    expect(canAccessAdminSettings(editor)).toBe(false);
    expect(canManageDomains(editor)).toBe(false);
    expect(canAssignAppsGlobally(editor)).toBe(true);
    expect(canAccessGovernancePage(editor)).toBe(true);
    expect(canReadApp(editor, APP_A1)).toBe(true);
    expect(canEditApp(editor, APP_B1)).toBe(true);
    expect(canManageDomainApps(editor, DOMAIN_B)).toBe(true);
    expect(canEditTeam(editor, TEAM_B1, DOMAIN_B)).toBe(true);
    expect(canManageTeamMembers(editor, TEAM_B1, DOMAIN_B)).toBe(false);
    expect(requiresOwnerCoordinationSafeguard(editor, APP_B1)).toBe(false);
  });

  it('enforces GLOBAL_READER can read everything globally without edit or admin access', () => {
    const reader = makeUser({ globalRole: 'GLOBAL_READER' });
    expect(canAccessAdminSettings(reader)).toBe(false);
    expect(canAssignAppsGlobally(reader)).toBe(false);
    expect(canAccessGovernancePage(reader)).toBe(false);
    expect(canReadDomain(reader, DOMAIN_A)).toBe(true);
    expect(canReadDomain(reader, DOMAIN_B)).toBe(true);
    expect(canReadApp(reader, APP_A1)).toBe(true);
    expect(canReadApp(reader, APP_B1)).toBe(true);
    expect(canEditApp(reader, APP_A1)).toBe(false);
    expect(canInitiateDowntime(reader)).toBe(true);
    expect(requiresOwnerCoordinationSafeguard(reader, APP_A1)).toBe(true);
    expect(canUseManualDowntimeWindow(reader, APP_A1, false)).toBe(false);
  });

  it('supports DOMAIN_MANAGER across multiple domains without leaking to unassigned domains', () => {
    const dm = makeUser({
      domainMemberships: [
        { domainId: DOMAIN_A, role: 'DOMAIN_MANAGER' },
        { domainId: DOMAIN_B, role: 'DOMAIN_VIEWER' },
      ],
    });
    expect(canAccessGovernancePage(dm)).toBe(true);
    expect(canEditApp(dm, APP_A1)).toBe(true);
    expect(canEditApp(dm, APP_A2)).toBe(true);
    expect(canEditApp(dm, APP_DOMAIN_ONLY)).toBe(true);
    expect(canManageTeamMembers(dm, TEAM_A1, DOMAIN_A)).toBe(true);
    expect(canManageDomainApps(dm, DOMAIN_A)).toBe(true);
    // Domain B is only VIEWER
    expect(canReadApp(dm, APP_B1)).toBe(true);
    expect(canEditApp(dm, APP_B1)).toBe(false);
    expect(canManageDomainApps(dm, DOMAIN_B)).toBe(false);
    expect(requiresOwnerCoordinationSafeguard(dm, APP_A1)).toBe(false);
    expect(requiresOwnerCoordinationSafeguard(dm, APP_B1)).toBe(true);
  });

  it('enforces strict team isolation for TEAM_MANAGER, TEAM_EDITOR, TEAM_VIEWER', () => {
    const teamViewer = makeUser({
      teamMemberships: [{ teamId: TEAM_A1, domainId: DOMAIN_A, role: 'TEAM_VIEWER' }],
    });
    expect(canReadApp(teamViewer, APP_A1)).toBe(true);
    expect(canReadApp(teamViewer, APP_A2)).toBe(false);
    expect(canReadApp(teamViewer, APP_DOMAIN_ONLY)).toBe(false);
    expect(canReadApp(teamViewer, APP_B1)).toBe(false);
    expect(canEditApp(teamViewer, APP_A1)).toBe(false);
    expect(canInitiateDowntime(teamViewer)).toBe(true);
    expect(requiresOwnerCoordinationSafeguard(teamViewer, APP_A1)).toBe(true);
    expect(requiresOwnerCoordinationSafeguard(teamViewer, APP_B1)).toBe(true);

    const teamEditor = makeUser({
      teamMemberships: [{ teamId: TEAM_A1, domainId: DOMAIN_A, role: 'TEAM_EDITOR' }],
    });
    expect(canEditApp(teamEditor, APP_A1)).toBe(true);
    expect(canReadApp(teamEditor, APP_A2)).toBe(false);
    expect(canReadApp(teamEditor, APP_DOMAIN_ONLY)).toBe(false);
    expect(canReadTeam(teamEditor, TEAM_A1, DOMAIN_A)).toBe(true);
    expect(canReadTeam(teamEditor, TEAM_A2, DOMAIN_A)).toBe(false);
    expect(canManageTeamMembers(teamEditor, TEAM_A1, DOMAIN_A)).toBe(false);

    const teamManager = makeUser({
      teamMemberships: [
        { teamId: TEAM_A1, domainId: DOMAIN_A, role: 'TEAM_MANAGER' },
        { teamId: TEAM_B1, domainId: DOMAIN_B, role: 'TEAM_VIEWER' },
      ],
    });
    expect(canManageTeamMembers(teamManager, TEAM_A1, DOMAIN_A)).toBe(true);
    expect(canManageTeamMembers(teamManager, TEAM_B1, DOMAIN_B)).toBe(false);
    expect(canEditApp(teamManager, APP_A1)).toBe(true);
    expect(canReadApp(teamManager, APP_A2)).toBe(false);
    expect(canReadApp(teamManager, APP_B1)).toBe(true);
    expect(canEditApp(teamManager, APP_B1)).toBe(false);
  });

  it('allows composing TEAM_EDITOR with DOMAIN_VIEWER cleanly', () => {
    const hybrid = makeUser({
      domainMemberships: [{ domainId: DOMAIN_A, role: 'DOMAIN_VIEWER' }],
      teamMemberships: [{ teamId: TEAM_A1, domainId: DOMAIN_A, role: 'TEAM_EDITOR' }],
    });
    expect(canEditApp(hybrid, APP_A1)).toBe(true);
    expect(canReadApp(hybrid, APP_A2)).toBe(true);
    expect(canEditApp(hybrid, APP_A2)).toBe(false);
    expect(canReadApp(hybrid, APP_DOMAIN_ONLY)).toBe(true);
    expect(canReadApp(hybrid, APP_B1)).toBe(false);
  });

  it('denies all access to INVITED or DISABLED users', () => {
    const invited = makeUser({ status: 'INVITED', globalRole: 'GLOBAL_ADMIN' });
    expect(canAccessAdminSettings(invited)).toBe(false);
    expect(canReadApp(invited, APP_A1)).toBe(false);
    expect(canInitiateDowntime(invited)).toBe(false);
  });

  it('evaluates effective team permissions when a Global Admin impersonates an INVITED TEAM_VIEWER', () => {
    const impersonatedViewer = makeUser({
      status: 'INVITED',
      teamMemberships: [{ teamId: TEAM_A1, domainId: DOMAIN_A, role: 'TEAM_VIEWER' }],
      impersonatedBy: {
        id: '88888888-8888-4888-8888-888888888888',
        email: 'admin@example.com',
        displayName: 'Global Admin',
      },
    });
    expect(canReadApp(impersonatedViewer, APP_A1)).toBe(true);
    expect(canReadApp(impersonatedViewer, APP_A2)).toBe(false);
    expect(canReadApp(impersonatedViewer, APP_DOMAIN_ONLY)).toBe(false);
    expect(canEditApp(impersonatedViewer, APP_A1)).toBe(false);
    expect(canAccessAdminSettings(impersonatedViewer)).toBe(false);
    expect(canInitiateDowntime(impersonatedViewer)).toBe(true);
  });
});
