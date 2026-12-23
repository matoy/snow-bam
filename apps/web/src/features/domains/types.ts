import type { HealthStatus } from '@snow-bam/shared';

export interface DomainEnvSummary {
  id: string;
  name: string;
  usedFor: string | null;
  healthStatus: HealthStatus;
  inDowntime: boolean;
  acknowledged: boolean;
  degraded: boolean;
}

export interface DomainViewItem {
  id: string;
  name: string;
  description: string | null;
  snowItDomainFilter: string | null;
  updatedAt: string;
  canManage: boolean;
  canAssignApps: boolean;
  managers: Array<{ userId: string; email: string; displayName: string }>;
  memberCount: number;
  teams: Array<{
    id: string;
    name: string;
    description: string | null;
    memberCount: number;
    appCount: number;
  }>;
  applications: Array<{
    id: string;
    sysId: string;
    name: string;
    itDomain: string | null;
    businessCriticality: string | null;
    operationalStatus: string | null;
    healthStatus: HealthStatus;
    inDowntime: boolean;
    acknowledged: boolean;
    degraded: boolean;
    environmentCount: number;
    environments?: DomainEnvSummary[];
    teamIds?: string[];
    snowDeepLink: string | null;
  }>;
  health: {
    status: HealthStatus;
    total: number;
    ok: number;
    warning: number;
    critical: number;
    unmonitored: number;
    degraded: number;
    inDowntime: number;
  };
}
