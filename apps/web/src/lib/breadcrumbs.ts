import { createContext, useContext } from 'react';

export interface BreadcrumbScope {
  domainId: string | null;
  teamId: string | null;
}

export interface BreadcrumbTeamEntry {
  name: string;
  domainId?: string | null;
}

export interface BreadcrumbEnvEntry {
  name: string;
  businessAppId?: string | null;
  businessAppName?: string | null;
}

export interface BreadcrumbRegistry {
  domains: Record<string, string>;
  teams: Record<string, BreadcrumbTeamEntry>;
  apps: Record<string, string>;
  envs: Record<string, BreadcrumbEnvEntry>;
}

export interface BreadcrumbPatch {
  domains?: Record<string, string>;
  teams?: Record<string, BreadcrumbTeamEntry>;
  apps?: Record<string, string>;
  envs?: Record<string, BreadcrumbEnvEntry>;
}

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export const EMPTY_BREADCRUMB_REGISTRY: BreadcrumbRegistry = {
  domains: {},
  teams: {},
  apps: {},
  envs: {},
};

export interface BreadcrumbContextValue {
  registry: BreadcrumbRegistry;
  publishEntities: (patch: BreadcrumbPatch) => void;
}

export const BreadcrumbContext = createContext<BreadcrumbContextValue>({
  registry: EMPTY_BREADCRUMB_REGISTRY,
  publishEntities: () => {},
});

export function useBreadcrumbRegistry(): BreadcrumbRegistry {
  return useContext(BreadcrumbContext).registry;
}

export function usePublishBreadcrumbEntities(): (patch: BreadcrumbPatch) => void {
  return useContext(BreadcrumbContext).publishEntities;
}

export function extractScopeParams(search: string): BreadcrumbScope {
  const params = new URLSearchParams(search);
  const domainIds = params.getAll('domainId').filter(Boolean);
  const teamIds = params.getAll('teamId').filter(Boolean);
  if (domainIds.length === 1 && teamIds.length === 0) {
    return { domainId: domainIds[0]!, teamId: null };
  }
  if (teamIds.length === 1 && domainIds.length === 0) {
    return { domainId: null, teamId: teamIds[0]! };
  }
  return { domainId: null, teamId: null };
}

export function appendScopeParams(
  path: string,
  scope: { domainId?: string | null; teamId?: string | null },
): string {
  const domainId = scope.domainId || null;
  const teamId = !domainId && scope.teamId ? scope.teamId : null;
  if (!domainId && !teamId) return path;

  const qIndex = path.indexOf('?');
  const basePath = qIndex === -1 ? path : path.slice(0, qIndex);
  const params = new URLSearchParams(qIndex === -1 ? '' : path.slice(qIndex + 1));
  if (domainId) {
    params.set('domainId', domainId);
    params.delete('teamId');
  } else if (teamId) {
    params.set('teamId', teamId);
    params.delete('domainId');
  }
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

interface BuildBreadcrumbParams {
  pathname: string;
  search: string;
  registry: BreadcrumbRegistry;
  labels: {
    domains: string;
    catalog: string;
    downtime: string;
    loading: string;
  };
}

function buildScopePrefix(
  scope: BreadcrumbScope,
  registry: BreadcrumbRegistry,
  labels: BuildBreadcrumbParams['labels'],
  linkLast: boolean,
): BreadcrumbItem[] {
  if (scope.domainId) {
    const domainName = registry.domains[scope.domainId] ?? labels.loading;
    return [
      { label: labels.domains, to: '/domains' },
      linkLast
        ? { label: domainName, to: `/?domainId=${encodeURIComponent(scope.domainId)}` }
        : { label: domainName },
    ];
  }
  if (scope.teamId) {
    const team = registry.teams[scope.teamId];
    const teamName = team?.name ?? labels.loading;
    const parentDomainId = team?.domainId ?? null;
    const items: BreadcrumbItem[] = [{ label: labels.domains, to: '/domains' }];
    if (parentDomainId) {
      items.push({
        label: registry.domains[parentDomainId] ?? labels.loading,
        to: `/?domainId=${encodeURIComponent(parentDomainId)}`,
      });
    }
    items.push(
      linkLast
        ? { label: teamName, to: `/?teamId=${encodeURIComponent(scope.teamId)}` }
        : { label: teamName },
    );
    return items;
  }
  return linkLast ? [{ label: labels.catalog, to: '/' }] : [];
}

export function buildBreadcrumbItems({
  pathname,
  search,
  registry,
  labels,
}: BuildBreadcrumbParams): BreadcrumbItem[] {
  const scope = extractScopeParams(search);
  const hasScope = Boolean(scope.domainId || scope.teamId);

  if (pathname === '/') {
    if (!hasScope) return [];
    return buildScopePrefix(scope, registry, labels, false);
  }

  const appMatch = pathname.match(/^\/applications\/([^/]+)$/);
  if (appMatch) {
    const appId = decodeURIComponent(appMatch[1]!);
    const items = buildScopePrefix(scope, registry, labels, true);
    items.push({ label: registry.apps[appId] ?? labels.loading });
    return items;
  }

  const envMatch = pathname.match(/^\/environments\/([^/]+)$/);
  if (envMatch) {
    const envId = decodeURIComponent(envMatch[1]!);
    const env = registry.envs[envId];
    const items = buildScopePrefix(scope, registry, labels, true);
    if (env?.businessAppId) {
      const appName = registry.apps[env.businessAppId] ?? env.businessAppName ?? labels.loading;
      items.push({
        label: appName,
        to: appendScopeParams(`/applications/${encodeURIComponent(env.businessAppId)}`, scope),
      });
    }
    items.push({ label: env?.name ?? labels.loading });
    return items;
  }

  if (pathname === '/downtime') {
    const envId = new URLSearchParams(search).get('envId')?.trim() ?? '';
    if (!envId) return [];
    const env = registry.envs[envId];
    const items = buildScopePrefix(scope, registry, labels, true);
    if (env?.businessAppId) {
      const appName = registry.apps[env.businessAppId] ?? env.businessAppName ?? labels.loading;
      items.push({
        label: appName,
        to: appendScopeParams(`/applications/${encodeURIComponent(env.businessAppId)}`, scope),
      });
    }
    items.push({
      label: env?.name ?? labels.loading,
      to: appendScopeParams(`/environments/${encodeURIComponent(envId)}`, scope),
    });
    items.push({ label: labels.downtime });
    return items;
  }

  return [];
}
