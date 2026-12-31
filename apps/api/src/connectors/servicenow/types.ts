import type { ChangeRequestInfo, CmdbItemKind, OwnerLookupLevel } from '@snow-bam/shared';

export interface RawCmdbItem {
  sysId: string;
  sysClassName: string;
  kind: CmdbItemKind;
  name: string;
  fqdn: string | null;
  ipAddress: string | null;
  category: string | null;
  manufacturer: string | null;
  os: string | null;
  itDomain: string | null;
  businessCriticality: string | null;
  operationalStatus: string | null;
  ownedBy: string | null;
  ownedByEmail: string | null;
  itApplicationOwner?: string | null;
  managedByGroup?: string | null;
  supportGroup: string | null;
  description: string | null;
  environmentName: string | null;
  snowDeepLink: string | null;
  attributes: Record<string, unknown>;
}

export interface RawCmdbRelation {
  parentSysId: string;
  childSysId: string;
  relationType: string;
}

export interface RawAppGraph {
  businessApp: RawCmdbItem;
  environments: RawCmdbItem[];
  dataInterfaces: RawCmdbItem[];
  counterpartApps: RawCmdbItem[];
  components: RawCmdbItem[];
  relations: RawCmdbRelation[];
}

export interface SnowCatalogSyncProgress {
  stage: 'apps' | 'relations' | 'items';
  step: string;
  appsTotal: number;
  itemsFetched: number;
  relationsFetched: number;
  percent: number;
}

export interface RawCatalogGraph {
  apps: RawCmdbItem[];
  items: RawCmdbItem[];
  relations: RawCmdbRelation[];
  envSysIds: string[];
}

export interface ResolvedOwner {
  name: string | null;
  email: string | null;
  fromLevel: 'business_app' | 'business_service' | 'none';
  fromField: string;
}

export interface SnowConnector {
  testConnection(): Promise<{ ok: boolean; message: string; sampleCount?: number }>;
  listBusinessApps(): Promise<RawCmdbItem[]>;
  fetchAppGraph(appSysId: string): Promise<RawAppGraph | null>;
  fetchFullCatalogGraph?(
    onProgress?: (p: SnowCatalogSyncProgress) => void | Promise<void>,
  ): Promise<RawCatalogGraph>;
  searchCIs(query: string, limit?: number): Promise<RawCmdbItem[]>;
  getCIBySysId(sysId: string): Promise<RawCmdbItem | null>;
  fetchDirectChildren?(
    parentSysId: string,
    limit?: number,
  ): Promise<{ children: RawCmdbItem[]; relations: RawCmdbRelation[] }>;
  listUpcomingChangeRequests(limit?: number): Promise<ChangeRequestInfo[]>;
  lookupChangeRequest(chgNumber: string): Promise<ChangeRequestInfo | null>;
  resolveItOwner(
    appSysId: string | null,
    envSysId: string | null,
    level: OwnerLookupLevel,
    fields: string | { businessAppField: string; businessServiceField: string },
  ): Promise<ResolvedOwner>;
  resolveBusinessServiceStakeholders(envSysId: string | null, fieldName: string): Promise<string[]>;
  buildDeepLink(sysClassName: string, sysId: string): string | null;
}
