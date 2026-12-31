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
  getManagedDomainIds,
  getManagedTeamIds,
  hasGlobalReadAccess,
  requiresOwnerCoordinationSafeguard,
} from './permissions.js';
import type { AppScope, AuthUser } from '../types/rbac.js';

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

describe('access matrix', () => {
  // Rights on domain A and its team A1, then on the unrelated domain B and team B1
  const rights: Record<string, (user: AuthUser) => boolean> = {
    settings: canAccessAdminSettings,
    domains: canManageDomains,
    assign: canAssignAppsGlobally,
    governance: canAccessGovernancePage,
    readAll: hasGlobalReadAccess,
    downtime: canInitiateDowntime,
    readDomain: (user) => canReadDomain(user, DOMAIN_A),
    domainApps: (user) => canManageDomainApps(user, DOMAIN_A),
    readTeam: (user) => canReadTeam(user, TEAM_A1, DOMAIN_A),
    editTeam: (user) => canEditTeam(user, TEAM_A1, DOMAIN_A),
    members: (user) => canManageTeamMembers(user, TEAM_A1, DOMAIN_A),
    readApp: (user) => canReadApp(user, APP_A1),
    editApp: (user) => canEditApp(user, APP_A1),
    readOther: (user) =>
      canReadApp(user, APP_B1) ||
      canReadDomain(user, DOMAIN_B) ||
      canReadTeam(user, TEAM_B1, DOMAIN_B),
    editOther: (user) =>
      canEditApp(user, APP_B1) ||
      canManageDomainApps(user, DOMAIN_B) ||
      canEditTeam(user, TEAM_B1, DOMAIN_B),
    otherMembers: (user) => canManageTeamMembers(user, TEAM_B1, DOMAIN_B),
  };
  const domain = (role: 'DOMAIN_MANAGER' | 'DOMAIN_VIEWER') => ({
    domainMemberships: [{ domainId: DOMAIN_A, role }],
  });
  const team = (role: 'TEAM_MANAGER' | 'TEAM_EDITOR' | 'TEAM_VIEWER') => ({
    teamMemberships: [{ teamId: TEAM_A1, domainId: DOMAIN_A, role }],
  });
  const readDomain = 'downtime readDomain readTeam readApp';
  const readTeam = 'downtime readTeam readApp';

  it.each<[string, Partial<AuthUser>, string]>([
    ['global admin', { globalRole: 'GLOBAL_ADMIN' }, Object.keys(rights).join(' ')],
    [
      'global editor',
      { globalRole: 'GLOBAL_EDITOR' },
      `${readDomain} assign governance readAll domainApps editTeam editApp readOther editOther`,
    ],
    ['global reader', { globalRole: 'GLOBAL_READER' }, `${readDomain} readAll readOther`],
    [
      'domain manager',
      domain('DOMAIN_MANAGER'),
      `${readDomain} governance domainApps editTeam members editApp`,
    ],
    ['domain viewer', domain('DOMAIN_VIEWER'), readDomain],
    ['team manager', team('TEAM_MANAGER'), `${readTeam} governance editTeam members editApp`],
    ['team editor', team('TEAM_EDITOR'), `${readTeam} editTeam editApp`],
    ['team viewer', team('TEAM_VIEWER'), readTeam],
    ['user without role', {}, 'downtime'],
    ['disabled admin', { globalRole: 'GLOBAL_ADMIN', status: 'DISABLED' }, ''],
    [
      'disabled manager',
      { ...domain('DOMAIN_MANAGER'), ...team('TEAM_MANAGER'), status: 'DISABLED' },
      '',
    ],
  ])('gives a %s exactly the expected rights', (_role, user, expected) => {
    const granted = Object.keys(rights).filter((right) => rights[right]!(makeUser(user)));
    expect(granted.sort()).toEqual(expected.split(' ').filter(Boolean).sort());
  });

  it('lists only the domains and teams a user manages', () => {
    const user = makeUser({
      domainMemberships: [
        { domainId: DOMAIN_A, role: 'DOMAIN_MANAGER' },
        { domainId: DOMAIN_B, role: 'DOMAIN_VIEWER' },
      ],
      teamMemberships: [
        { teamId: TEAM_A1, domainId: DOMAIN_A, role: 'TEAM_EDITOR' },
        { teamId: TEAM_B1, domainId: DOMAIN_B, role: 'TEAM_MANAGER' },
      ],
    });
    expect(getManagedDomainIds(user)).toEqual([DOMAIN_A]);
    expect(getManagedTeamIds(user)).toEqual([TEAM_B1]);
  });
});
