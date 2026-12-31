import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  BreadcrumbContext,
  EMPTY_BREADCRUMB_REGISTRY,
  type BreadcrumbEnvEntry,
  type BreadcrumbPatch,
  type BreadcrumbRegistry,
  type BreadcrumbTeamEntry,
} from './breadcrumbs';

function mergeStringMap(
  prev: Record<string, string>,
  patch?: Record<string, string>,
): Record<string, string> {
  if (!patch) return prev;
  let changed = false;
  const next = { ...prev };
  for (const [id, value] of Object.entries(patch)) {
    if (!id || !value) continue;
    if (next[id] !== value) {
      next[id] = value;
      changed = true;
    }
  }
  return changed ? next : prev;
}

function mergeTeamMap(
  prev: Record<string, BreadcrumbTeamEntry>,
  patch?: Record<string, BreadcrumbTeamEntry>,
): Record<string, BreadcrumbTeamEntry> {
  if (!patch) return prev;
  let changed = false;
  const next = { ...prev };
  for (const [id, entry] of Object.entries(patch)) {
    if (!id || !entry.name) continue;
    const cur = next[id];
    const domainId = entry.domainId ?? cur?.domainId ?? null;
    if (!cur || cur.name !== entry.name || (cur.domainId ?? null) !== domainId) {
      next[id] = { name: entry.name, domainId };
      changed = true;
    }
  }
  return changed ? next : prev;
}

function mergeEnvMap(
  prev: Record<string, BreadcrumbEnvEntry>,
  patch?: Record<string, BreadcrumbEnvEntry>,
): Record<string, BreadcrumbEnvEntry> {
  if (!patch) return prev;
  let changed = false;
  const next = { ...prev };
  for (const [id, entry] of Object.entries(patch)) {
    if (!id || !entry.name) continue;
    const cur = next[id];
    const businessAppId = entry.businessAppId ?? cur?.businessAppId ?? null;
    const businessAppName = entry.businessAppName ?? cur?.businessAppName ?? null;
    if (
      !cur ||
      cur.name !== entry.name ||
      (cur.businessAppId ?? null) !== businessAppId ||
      (cur.businessAppName ?? null) !== businessAppName
    ) {
      next[id] = { name: entry.name, businessAppId, businessAppName };
      changed = true;
    }
  }
  return changed ? next : prev;
}

export function BreadcrumbProvider({ children }: { children: ReactNode }) {
  const [registry, setRegistry] = useState<BreadcrumbRegistry>(EMPTY_BREADCRUMB_REGISTRY);

  const publishEntities = useCallback((patch: BreadcrumbPatch) => {
    setRegistry((prev) => {
      const domains = mergeStringMap(prev.domains, patch.domains);
      const teams = mergeTeamMap(prev.teams, patch.teams);
      const apps = mergeStringMap(prev.apps, patch.apps);
      const envs = mergeEnvMap(prev.envs, patch.envs);
      if (
        domains === prev.domains &&
        teams === prev.teams &&
        apps === prev.apps &&
        envs === prev.envs
      ) {
        return prev;
      }
      return { domains, teams, apps, envs };
    });
  }, []);

  const value = useMemo(() => ({ registry, publishEntities }), [registry, publishEntities]);

  return <BreadcrumbContext.Provider value={value}>{children}</BreadcrumbContext.Provider>;
}
