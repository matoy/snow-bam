import type { DomainRole, GlobalRole, TeamRole } from '@snow-bam/shared';
import type { DirectoryUser } from '../../components/UserEmailPicker';

export interface AppOption {
  id: string;
  sysId: string;
  name: string;
  itDomain: string | null;
}

export interface GovernanceDomain {
  id: string;
  name: string;
  description: string | null;
  snowItDomainFilter: string | null;
  canManage: boolean;
  canAssignApps: boolean;
  members: Array<{
    userId: string;
    email: string;
    displayName: string;
    status: string;
    role: DomainRole;
  }>;
  appIds: string[];
}

export interface GovernanceTeam {
  id: string;
  domainId: string;
  name: string;
  description: string | null;
  snowManagedByGroupFilter: string | null;
  snowManagedByGroupFilters?: string[];
  canManageMembers: boolean;
  canAssignApps: boolean;
  members: Array<{
    userId: string;
    email: string;
    displayName: string;
    status: string;
    role: TeamRole;
  }>;
  appIds: string[];
}

export interface GovernanceUser {
  id: string;
  email: string;
  displayName: string;
  status: string;
  globalRole: GlobalRole | null;
  isLocalAccount: boolean;
  oidcBound?: boolean;
  lastLoginAt?: string | null;
  domainIds?: string[];
  teamIds?: string[];
}

export interface GovernanceOverview {
  domains: GovernanceDomain[];
  teams: GovernanceTeam[];
  users: GovernanceUser[];
  directoryUsers?: DirectoryUser[];
  applications: AppOption[];
  availableSnowItDomains?: Array<{ value: string; appCount: number }>;
  availableSnowManagedByGroups?: Array<{ value: string; appCount: number }>;
}

export interface EditingDomainState {
  id: string;
  name: string;
  description: string;
  snowItDomainFilter: string;
  autoAssignMatchingApps: boolean;
}

export interface EditingTeamState {
  id: string;
  name: string;
  description: string;
  snowManagedByGroupFilters: string[];
  autoAssignMatchingApps: boolean;
}
