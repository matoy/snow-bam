import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import {
  canAccessAdminSettings,
  matchesSupervisionFilters,
  rollupApplicationHealth,
  type ApplicationSummary,
  type AuthUser,
  type HealthStatus,
  type TriStateFilterValue,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { extractScopeParams, usePublishBreadcrumbEntities } from '../lib/breadcrumbs';
import { useToast } from '../lib/toast-context';
import { SyncProgressPanel } from '../components/SyncProgressPanel';
import { ApplicationCard } from '../features/catalog/ApplicationCard';
import { CatalogFiltersBar, type CatalogFacets } from '../features/catalog/CatalogFiltersBar';
import { DomainsSummaryTiles } from '../features/domains/DomainsSummaryTiles';

interface CatalogResponse {
  applications: ApplicationSummary[];
  facets: CatalogFacets;
}

const VALID_HEALTH_STATUSES = new Set<HealthStatus>([
  'OK',
  'WARNING',
  'CRITICAL',
  'UNKNOWN',
  'UNMONITORED',
]);

export function CatalogPage({ user }: { user: AuthUser }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [itDomains, setItDomains] = useState<string[]>([]);
  const [businessCriticalities, setBusinessCriticalities] = useState<string[]>([]);
  const [operationalStatuses, setOperationalStatuses] = useState<string[]>([]);
  const [selectedStatuses, setSelectedStatuses] = useState<HealthStatus[]>(() =>
    searchParams
      .getAll('healthStatus')
      .map((s) => s.toUpperCase() as HealthStatus)
      .filter((s) => VALID_HEALTH_STATUSES.has(s)),
  );
  const [selectedUsedFor, setSelectedUsedFor] = useState<string[]>([]);
  const [downtimeFilter, setDowntimeFilter] = useState<TriStateFilterValue>('all');
  const [ackFilter, setAckFilter] = useState<TriStateFilterValue>('all');
  const [managedByGroups, setManagedByGroups] = useState<string[]>([]);
  const [itApplicationOwners, setItApplicationOwners] = useState<string[]>([]);
  const [showUnmonitored, setShowUnmonitored] = useState(false);
  const [activeSyncRunId, setActiveSyncRunId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [search]);

  const scopeDomainIds = searchParams.getAll('domainId').filter(Boolean);
  const scopeTeamIds = searchParams.getAll('teamId').filter(Boolean);
  const breadcrumbScope = useMemo(
    () => extractScopeParams(searchParams.toString()),
    [searchParams],
  );

  const params = new URLSearchParams();
  if (debouncedSearch) params.set('search', debouncedSearch);
  for (const v of itDomains) params.append('itDomain', v);
  for (const v of businessCriticalities) params.append('businessCriticality', v);
  for (const v of operationalStatuses) params.append('operationalStatus', v);
  for (const v of managedByGroups) params.append('managedByGroup', v);
  for (const v of itApplicationOwners) params.append('itApplicationOwner', v);
  for (const v of scopeDomainIds) params.append('domainId', v);
  for (const v of scopeTeamIds) params.append('teamId', v);

  const query = useQuery({
    queryKey: ['applications', params.toString()],
    queryFn: () => apiFetch<CatalogResponse>(`/api/v1/applications?${params.toString()}`),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

  const syncMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; runId: string }>('/api/v1/admin/sync/catalog', { method: 'POST' }),
    onSuccess: (res) => {
      setActiveSyncRunId(res.runId);
    },
    onError: (err) => {
      showToast('error', err instanceof Error ? err.message : t('common.error'));
    },
  });

  const removeScopeParam = (key: 'domainId' | 'teamId', value: string) => {
    const next = new URLSearchParams(searchParams);
    const remaining = next.getAll(key).filter((v) => v !== value);
    next.delete(key);
    for (const v of remaining) next.append(key, v);
    setSearchParams(next);
  };

  const resetFilters = () => {
    setSearch('');
    setItDomains([]);
    setBusinessCriticalities([]);
    setOperationalStatuses([]);
    setSelectedStatuses([]);
    setSelectedUsedFor([]);
    setDowntimeFilter('all');
    setAckFilter('all');
    setManagedByGroups([]);
    setItApplicationOwners([]);
    if (
      scopeDomainIds.length > 0 ||
      scopeTeamIds.length > 0 ||
      searchParams.getAll('healthStatus').length > 0
    ) {
      const next = new URLSearchParams(searchParams);
      next.delete('domainId');
      next.delete('teamId');
      next.delete('healthStatus');
      setSearchParams(next);
    }
  };

  const toggleStatus = (status: HealthStatus) => {
    setSelectedStatuses((prev) =>
      prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status],
    );
  };

  const facets = query.data?.facets;
  const rawApps = useMemo(() => query.data?.applications ?? [], [query.data?.applications]);
  const publishBreadcrumb = usePublishBreadcrumbEntities();
  useEffect(() => {
    if (rawApps.length === 0) return;
    const domainsMap: Record<string, string> = {};
    const teamsMap: Record<string, { name: string; domainId: string }> = {};
    const appsMap: Record<string, string> = {};
    const envsMap: Record<
      string,
      { name: string; businessAppId: string; businessAppName: string }
    > = {};
    for (const app of rawApps) {
      appsMap[app.id] = app.name;
      for (const d of app.assignedDomains) domainsMap[d.id] = d.name;
      for (const tm of app.assignedTeams) {
        teamsMap[tm.id] = { name: tm.name, domainId: tm.domainId };
      }
      for (const env of app.environments) {
        envsMap[env.id] = { name: env.name, businessAppId: app.id, businessAppName: app.name };
      }
    }
    publishBreadcrumb({ domains: domainsMap, teams: teamsMap, apps: appsMap, envs: envsMap });
  }, [rawApps, publishBreadcrumb]);
  const usedForOptions = useMemo(
    () =>
      (facets?.usedForOptions ?? []).map((opt) => ({
        value: opt.value,
        label: `${opt.value} (${opt.count})`,
      })),
    [facets?.usedForOptions],
  );

  const envProjectedApps = useMemo(() => {
    if (selectedUsedFor.length === 0) return rawApps;
    const targetLower = new Set(selectedUsedFor.map((v) => v.toLowerCase()));
    return rawApps
      .map((app) => {
        const matchingEnvs = app.environments.filter((env) => {
          const val = (env.usedFor ?? '').trim().toLowerCase();
          return Boolean(val && targetLower.has(val));
        });
        if (matchingEnvs.length === 0) return null;
        return {
          ...app,
          environments: matchingEnvs,
          healthStatus: rollupApplicationHealth(matchingEnvs.map((e) => e.healthStatus)),
          inDowntime: matchingEnvs.some((e) => e.inDowntime),
          acknowledged: matchingEnvs.some((e) => e.acknowledged),
          degraded: matchingEnvs.some((e) => e.degraded),
        };
      })
      .filter((a): a is ApplicationSummary => a !== null);
  }, [rawApps, selectedUsedFor]);

  const supervisionCounts = useMemo(() => {
    let downtime = 0;
    let ack = 0;
    for (const app of envProjectedApps) {
      if (app.inDowntime) downtime += 1;
      if (app.acknowledged) ack += 1;
    }
    return { downtime, ack };
  }, [envProjectedApps]);

  const supervisionFilteredApps = useMemo(() => {
    if (downtimeFilter === 'all' && ackFilter === 'all') return envProjectedApps;
    return envProjectedApps.filter((a) => matchesSupervisionFilters(a, downtimeFilter, ackFilter));
  }, [envProjectedApps, downtimeFilter, ackFilter]);

  const metrics = useMemo(() => {
    let totalEnvs = 0;
    let okCount = 0;
    let warnCount = 0;
    let critCount = 0;
    let unmonitoredCount = 0;
    for (const app of supervisionFilteredApps) {
      totalEnvs += app.environments.length;
      if (app.healthStatus === 'OK') okCount += 1;
      else if (app.healthStatus === 'WARNING') warnCount += 1;
      else if (app.healthStatus === 'CRITICAL') critCount += 1;
      else if (app.healthStatus === 'UNMONITORED') unmonitoredCount += 1;
    }
    return {
      appsCount: supervisionFilteredApps.length,
      totalEnvs,
      okCount,
      warnCount,
      critCount,
      unmonitoredCount,
    };
  }, [supervisionFilteredApps]);

  const effectiveShowUnmonitored = showUnmonitored || selectedStatuses.includes('UNMONITORED');
  const displayedApps = useMemo(() => {
    if (selectedStatuses.length > 0) {
      return supervisionFilteredApps.filter((a) => selectedStatuses.includes(a.healthStatus));
    }
    return effectiveShowUnmonitored
      ? supervisionFilteredApps
      : supervisionFilteredApps.filter((a) => a.healthStatus !== 'UNMONITORED');
  }, [supervisionFilteredApps, selectedStatuses, effectiveShowUnmonitored]);

  const hasActiveFilters =
    Boolean(search.trim()) ||
    itDomains.length > 0 ||
    businessCriticalities.length > 0 ||
    operationalStatuses.length > 0 ||
    selectedStatuses.length > 0 ||
    selectedUsedFor.length > 0 ||
    downtimeFilter !== 'all' ||
    ackFilter !== 'all' ||
    managedByGroups.length > 0 ||
    itApplicationOwners.length > 0 ||
    scopeDomainIds.length > 0 ||
    scopeTeamIds.length > 0;

  return (
    <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t('catalog.title')}</h1>
          <p className="text-sm text-[var(--text-secondary)]">{t('catalog.subtitle')}</p>
        </div>
        {canAccessAdminSettings(user) && (
          <button
            type="button"
            onClick={() => syncMutation.mutate()}
            disabled={syncMutation.isPending}
            className="btn-secondary inline-flex items-center gap-2 text-sm cursor-pointer"
          >
            <RefreshCw size={15} className={syncMutation.isPending ? 'animate-spin' : ''} />
            {t('catalog.syncCatalog')}
          </button>
        )}
      </div>

      {canAccessAdminSettings(user) && (
        <SyncProgressPanel activeRunId={activeSyncRunId} showWhenIdle={false} />
      )}

      <DomainsSummaryTiles
        primaryLabel={t('nav.catalog')}
        primaryCount={metrics.appsCount}
        secondaryLabel={t('catalog.environmentsCount')}
        secondaryCount={metrics.totalEnvs}
        okCount={metrics.okCount}
        warnCount={metrics.warnCount}
        critCount={metrics.critCount}
        selectedStatuses={selectedStatuses}
        onClearStatuses={() => setSelectedStatuses([])}
        onToggleStatus={toggleStatus}
      />

      <CatalogFiltersBar
        search={search}
        onSearchChange={setSearch}
        facets={facets}
        usedForOptions={usedForOptions}
        selectedUsedFor={selectedUsedFor}
        onSelectedUsedForChange={setSelectedUsedFor}
        itDomains={itDomains}
        onItDomainsChange={setItDomains}
        businessCriticalities={businessCriticalities}
        onBusinessCriticalitiesChange={setBusinessCriticalities}
        operationalStatuses={operationalStatuses}
        onOperationalStatusesChange={setOperationalStatuses}
        managedByGroups={managedByGroups}
        onManagedByGroupsChange={setManagedByGroups}
        itApplicationOwners={itApplicationOwners}
        onItApplicationOwnersChange={setItApplicationOwners}
        selectedStatuses={selectedStatuses}
        onSelectedStatusesChange={setSelectedStatuses}
        downtimeFilter={downtimeFilter}
        onDowntimeFilterChange={setDowntimeFilter}
        ackFilter={ackFilter}
        onAckFilterChange={setAckFilter}
        supervisionCounts={supervisionCounts}
        effectiveShowUnmonitored={effectiveShowUnmonitored}
        onShowUnmonitoredChange={setShowUnmonitored}
        unmonitoredCount={metrics.unmonitoredCount}
        displayedCount={displayedApps.length}
        totalCount={supervisionFilteredApps.length}
        scopeDomainIds={scopeDomainIds}
        scopeTeamIds={scopeTeamIds}
        onRemoveScopeParam={removeScopeParam}
        hasActiveFilters={hasActiveFilters}
        onResetFilters={resetFilters}
      />

      {query.isLoading ? (
        <div className="py-12 text-center text-sm text-[var(--text-secondary)]">
          {t('common.loading')}
        </div>
      ) : displayedApps.length === 0 ? (
        <div className="surface-card p-10 text-center space-y-3 text-sm text-[var(--text-secondary)]">
          <div>
            {metrics.unmonitoredCount > 0 && !effectiveShowUnmonitored
              ? t('catalog.unmonitoredHiddenHint', { count: metrics.unmonitoredCount })
              : t('catalog.noApps')}
          </div>
          {metrics.unmonitoredCount > 0 && !effectiveShowUnmonitored && (
            <button
              type="button"
              onClick={() => setShowUnmonitored(true)}
              className="btn-secondary text-xs cursor-pointer"
            >
              {t('catalog.showUnmonitored', { count: metrics.unmonitoredCount })}
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {displayedApps.map((app) => (
            <ApplicationCard key={app.id} app={app} scope={breadcrumbScope} />
          ))}
        </div>
      )}
    </div>
  );
}
