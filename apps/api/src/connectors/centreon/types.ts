import type { CentreonServiceCheck, HealthStatus } from '@snow-bam/shared';

export interface CentreonHostSnapshot {
  hostId: number;
  hostName: string;
  hostAlias: string | null;
  hostAddress: string | null;
  hostStatus: HealthStatus;
  inDowntime: boolean;
  acknowledged: boolean;
  output: string;
  services: CentreonServiceCheck[];
  deepLink: string | null;
}

export interface CentreonDowntimeResource {
  type: 'host' | 'service';
  id: number;
  parentHostId?: number;
}

export interface CentreonDowntimePayload {
  startTime: string;
  endTime: string;
  comment: string;
  withServices: boolean;
  resources: CentreonDowntimeResource[];
}

export interface CentreonFetchProgress {
  page: number;
  totalPages: number;
  resourcesFetched: number;
  hostsCount: number;
  servicesCount: number;
  isApproximate?: boolean;
}

export interface CentreonConnector {
  testConnection(): Promise<{ ok: boolean; message: string; hostCount?: number }>;
  fetchAllHostsWithServices(
    onProgress?: (p: CentreonFetchProgress) => void | Promise<void>,
  ): Promise<CentreonHostSnapshot[]>;
  fetchHostsByIds(hostIds: number[]): Promise<CentreonHostSnapshot[]>;
  searchHosts(query: string, limit?: number): Promise<CentreonHostSnapshot[]>;
  scheduleDowntime(
    payload: CentreonDowntimePayload,
  ): Promise<{ ok: boolean; appliedCount: number }>;
  buildDeepLink(hostName: string): string | null;
}
