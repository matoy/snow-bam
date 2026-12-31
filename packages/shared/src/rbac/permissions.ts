import type { AppScope, AuthUser } from '../types/rbac.js';

/**
 * Pure, orthogonal RBAC evaluator covering all 8 roles:
 * - Global: GLOBAL_ADMIN, GLOBAL_EDITOR, GLOBAL_READER
 * - Domain (multi-domain): DOMAIN_MANAGER, DOMAIN_VIEWER
 * - Team (multi-team, strictly isolated to assigned teams): TEAM_MANAGER, TEAM_EDITOR, TEAM_VIEWER
 */

export function isEffectiveActiveUser(user: AuthUser): boolean {
  return user.status === 'ACTIVE' || (user.status === 'INVITED' && Boolean(user.impersonatedBy));
}

export function canAccessAdminSettings(user: AuthUser): boolean {
  return isEffectiveActiveUser(user) && user.globalRole === 'GLOBAL_ADMIN';
}

export function canManageDomains(user: AuthUser): boolean {
  return isEffectiveActiveUser(user) && user.globalRole === 'GLOBAL_ADMIN';
}

export function canAssignAppsGlobally(user: AuthUser): boolean {
  return (
    isEffectiveActiveUser(user) &&
    (user.globalRole === 'GLOBAL_ADMIN' || user.globalRole === 'GLOBAL_EDITOR')
  );
}

export function hasGlobalReadAccess(user: AuthUser): boolean {
  return (
    isEffectiveActiveUser(user) &&
    (user.globalRole === 'GLOBAL_ADMIN' ||
      user.globalRole === 'GLOBAL_EDITOR' ||
      user.globalRole === 'GLOBAL_READER')
  );
}

export function hasGlobalEditAccess(user: AuthUser): boolean {
  return (
    isEffectiveActiveUser(user) &&
    (user.globalRole === 'GLOBAL_ADMIN' || user.globalRole === 'GLOBAL_EDITOR')
  );
}

export function isDomainManager(user: AuthUser, domainId: string): boolean {
  if (!isEffectiveActiveUser(user)) return false;
  if (user.globalRole === 'GLOBAL_ADMIN') return true;
  return user.domainMemberships.some((m) => m.domainId === domainId && m.role === 'DOMAIN_MANAGER');
}

export function canManageDomainApps(user: AuthUser, domainId: string): boolean {
  if (!isEffectiveActiveUser(user)) return false;
  if (hasGlobalEditAccess(user)) return true;
  return isDomainManager(user, domainId);
}

export function canReadDomain(user: AuthUser, domainId: string): boolean {
  if (!isEffectiveActiveUser(user)) return false;
  if (hasGlobalReadAccess(user)) return true;
  return user.domainMemberships.some((m) => m.domainId === domainId);
}

export function isTeamManager(user: AuthUser, teamId: string, domainId?: string): boolean {
  if (!isEffectiveActiveUser(user)) return false;
  if (user.globalRole === 'GLOBAL_ADMIN') return true;
  if (domainId && isDomainManager(user, domainId)) return true;
  return user.teamMemberships.some((m) => m.teamId === teamId && m.role === 'TEAM_MANAGER');
}

export function canManageTeamMembers(user: AuthUser, teamId: string, domainId?: string): boolean {
  return isTeamManager(user, teamId, domainId);
}

export function canReadTeam(user: AuthUser, teamId: string, domainId: string): boolean {
  if (!isEffectiveActiveUser(user)) return false;
  if (canReadDomain(user, domainId)) return true;
  return user.teamMemberships.some((m) => m.teamId === teamId);
}

export function canEditTeam(user: AuthUser, teamId: string, domainId: string): boolean {
  if (!isEffectiveActiveUser(user)) return false;
  if (hasGlobalEditAccess(user)) return true;
  if (isDomainManager(user, domainId)) return true;
  return user.teamMemberships.some(
    (m) => m.teamId === teamId && (m.role === 'TEAM_MANAGER' || m.role === 'TEAM_EDITOR'),
  );
}

function allRelevantDomainIds(scope: AppScope): Set<string> {
  return new Set<string>([...scope.domainIds, ...scope.teamDomainIds]);
}

export function canReadApp(user: AuthUser, scope: AppScope): boolean {
  if (!isEffectiveActiveUser(user)) return false;
  if (hasGlobalReadAccess(user)) return true;

  const relevantDomains = allRelevantDomainIds(scope);
  if (user.domainMemberships.some((m) => relevantDomains.has(m.domainId))) {
    return true;
  }

  // Strictly isolated to assigned teams for team-level roles
  const teamIdSet = new Set(scope.teamIds);
  return user.teamMemberships.some((m) => teamIdSet.has(m.teamId));
}

export function canEditApp(user: AuthUser, scope: AppScope): boolean {
  if (!isEffectiveActiveUser(user)) return false;
  if (hasGlobalEditAccess(user)) return true;

  const relevantDomains = allRelevantDomainIds(scope);
  if (
    user.domainMemberships.some(
      (m) => m.role === 'DOMAIN_MANAGER' && relevantDomains.has(m.domainId),
    )
  ) {
    return true;
  }

  const teamIdSet = new Set(scope.teamIds);
  return user.teamMemberships.some(
    (m) => teamIdSet.has(m.teamId) && (m.role === 'TEAM_MANAGER' || m.role === 'TEAM_EDITOR'),
  );
}

/**
 * Any active authenticated user may schedule a CHG-backed downtime on any modeled environment
 * (including TEAM_VIEWER, GLOBAL_READER, or users outside the app's team/domain).
 */
export function canInitiateDowntime(user: AuthUser): boolean {
  return isEffectiveActiveUser(user);
}

/**
 * Returns true if the user does NOT have edit permissions on the target app/environment,
 * meaning the UI and API MUST enforce the App Owner coordination safeguard modal & confirmation.
 */
export function requiresOwnerCoordinationSafeguard(user: AuthUser, scope: AppScope): boolean {
  return !canEditApp(user, scope);
}

/**
 * Returns true if the user can use manual (non-CHG) downtime windows on this app.
 * Manual windows require both edit permission on the app AND admin policy allowing manual mode.
 */
export function canUseManualDowntimeWindow(
  user: AuthUser,
  scope: AppScope,
  requireApprovedChg: boolean,
): boolean {
  if (requireApprovedChg) return false;
  return canEditApp(user, scope);
}

export function canAccessGovernancePage(user: AuthUser): boolean {
  if (!isEffectiveActiveUser(user)) return false;
  if (user.globalRole === 'GLOBAL_ADMIN' || user.globalRole === 'GLOBAL_EDITOR') return true;
  if (user.domainMemberships.some((m) => m.role === 'DOMAIN_MANAGER')) return true;
  if (user.teamMemberships.some((m) => m.role === 'TEAM_MANAGER')) return true;
  return false;
}

export function getManagedDomainIds(user: AuthUser): string[] {
  return user.domainMemberships.filter((m) => m.role === 'DOMAIN_MANAGER').map((m) => m.domainId);
}

export function getManagedTeamIds(user: AuthUser): string[] {
  return user.teamMemberships.filter((m) => m.role === 'TEAM_MANAGER').map((m) => m.teamId);
}
