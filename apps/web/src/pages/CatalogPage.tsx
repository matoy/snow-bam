import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { keepPreviousData, useQuery, useMutation } from '@tanstack/react-query';
import { Clock, ExternalLink, RefreshCw, Search, ShieldCheck, Layers, X } from 'lucide-react';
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
import { HealthBadge } from '../components/HealthBadge';
import { MultiSelectFilter } from '../components/MultiSelectFilter';
import { SyncProgressPanel } from '../components/SyncProgressPanel';
import { TriStateFilter } from '../components/TriStateFilter';

interface CatalogResponse {
  applications: ApplicationSummary[];
  facets: {
    itDomains: string[];
    businessCriticalities: string[];
    operationalStatuses: string[];
    supportGroups: string[];
    managedByGroups?: string[];
    owners: string[];
    itApplicationOwners?: string[];
    usedForOptions?: Array<{ value: string; count: number }>;
    itDomainFieldLabel: string;
    businessCriticalityFieldLabel: string;
  };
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

  // Do NOT pass healthStatus or usedFor to the API so summary tiles & used_for projection
  // remain instant and accurate client-side, matching DomainsPage.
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
  const usedForOptions = useMemo(
    () =>
      (facets?.usedForOptions ?? []).map((opt) => ({
        value: opt.value,
        label: `${opt.value} (${opt.count})`,
      })),
    [facets?.usedForOptions],
  );
  const criticalityOptions = (facets?.businessCriticalities ?? []).map((v) => ({
    value: v,
    label: v,
  }));

  // Stage 1: Project apps and rolled-up health onto selected environment `used_for` values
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

  // Stage 1b: Live Downtime & ACK counts across env-projected apps (before applying them)
  const supervisionCounts = useMemo(() => {
    let downtime = 0;
    let ack = 0;
    for (const app of envProjectedApps) {
      if (app.inDowntime) downtime += 1;
      if (app.acknowledged) ack += 1;
    }
    return { downtime, ack };
  }, [envProjectedApps]);

  // Stage 1c: Apply 3-state Downtime & ACK supervision filters
  const supervisionFilteredApps = useMemo(() => {
    if (downtimeFilter === 'all' && ackFilter === 'all') return envProjectedApps;
    return envProjectedApps.filter((a) => matchesSupervisionFilters(a, downtimeFilter, ackFilter));
  }, [envProjectedApps, downtimeFilter, ackFilter]);

  // Stage 2: Summary metrics from projected & supervision-filtered applications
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

  // Stage 3: Apply clickable status tiles & showUnmonitored filter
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

  const triStateLabels = {
    all: t('status.supervisionFilterAll'),
    only: t('status.supervisionFilterOnly'),
    exclude: t('status.supervisionFilterExclude'),
  };

  const statusTileClass = (status: HealthStatus, ringClass: string, bgClass: string) => {
    const isActive = selectedStatuses.includes(status);
    const dimmed = selectedStatuses.length > 0 && !isActive;
    return `surface-card px-4 py-3 text-left transition cursor-pointer hover:bg-[var(--bg-subtle)] ${
      isActive ? `ring-2 ${ringClass} ${bgClass}` : ''
    } ${dimmed ? 'opacity-60 hover:opacity-100' : ''}`;
  };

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

      {/* Summary metrics (interactive status filter tiles, aligned with DomainsPage) */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <button
          type="button"
          aria-pressed={selectedStatuses.length === 0}
          title={selectedStatuses.length > 0 ? t('domains.clearStatusFilter') : undefined}
          onClick={() => setSelectedStatuses([])}
          className={`surface-card px-4 py-3 text-left transition cursor-pointer hover:bg-[var(--bg-subtle)] ${
            selectedStatuses.length > 0 ? 'ring-1 ring-[var(--border-color)]' : ''
          }`}
        >
          <div className="text-[11px] uppercase text-[var(--text-secondary)] flex items-center justify-between gap-1">
            <span>{t('nav.catalog')}</span>
            {selectedStatuses.length > 0 && (
              <span className="text-[10px] font-medium text-[var(--accent)] normal-case">
                {t('domains.clearStatusFilter')}
              </span>
            )}
          </div>
          <div className="text-xl font-bold">{metrics.appsCount}</div>
        </button>
        <div className="surface-card px-4 py-3">
          <div className="text-[11px] uppercase text-[var(--text-secondary)]">
            {t('catalog.environmentsCount')}
          </div>
          <div className="text-xl font-bold">{metrics.totalEnvs}</div>
        </div>
        <button
          type="button"
          aria-pressed={selectedStatuses.includes('OK')}
          title={t('domains.clickToFilterStatus')}
          onClick={() => toggleStatus('OK')}
          className={statusTileClass('OK', 'ring-[var(--status-ok)]', 'bg-[var(--status-ok-bg)]')}
        >
          <div className="text-[11px] uppercase text-[var(--text-secondary)]">{t('status.OK')}</div>
          <div className="text-xl font-bold text-[var(--status-ok)]">{metrics.okCount}</div>
        </button>
        <button
          type="button"
          aria-pressed={selectedStatuses.includes('WARNING')}
          title={t('domains.clickToFilterStatus')}
          onClick={() => toggleStatus('WARNING')}
          className={statusTileClass(
            'WARNING',
            'ring-[var(--status-warning)]',
            'bg-[var(--status-warning-bg)]',
          )}
        >
          <div className="text-[11px] uppercase text-[var(--text-secondary)]">
            {t('status.WARNING')}
          </div>
          <div className="text-xl font-bold text-[var(--status-warning)]">{metrics.warnCount}</div>
        </button>
        <button
          type="button"
          aria-pressed={selectedStatuses.includes('CRITICAL')}
          title={t('domains.clickToFilterStatus')}
          onClick={() => toggleStatus('CRITICAL')}
          className={statusTileClass(
            'CRITICAL',
            'ring-[var(--status-critical)]',
            'bg-[var(--status-critical-bg)]',
          )}
        >
          <div className="text-[11px] uppercase text-[var(--text-secondary)]">
            {t('status.CRITICAL')}
          </div>
          <div className="text-xl font-bold text-[var(--status-critical)]">{metrics.critCount}</div>
        </button>
      </div>

      {/* Multi-select Filter Bar */}
      <div className="surface-card p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 gap-3">
          <div className="relative xl:col-span-2">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('catalog.searchPlaceholder')}
              aria-label={t('common.search')}
              className="input-field w-full pl-9"
            />
          </div>

          <MultiSelectFilter
            label={t('catalog.filterEnvironment')}
            options={usedForOptions}
            selected={selectedUsedFor}
            onChange={setSelectedUsedFor}
            clearLabel={t('catalog.resetFilters')}
          />

          <MultiSelectFilter
            label={t('catalog.filterDomain')}
            options={(facets?.itDomains ?? []).map((v) => ({ value: v, label: v }))}
            selected={itDomains}
            onChange={setItDomains}
            clearLabel={t('catalog.resetFilters')}
          />

          <MultiSelectFilter
            label={t('catalog.filterCriticality')}
            options={criticalityOptions}
            selected={businessCriticalities}
            onChange={setBusinessCriticalities}
            clearLabel={t('catalog.resetFilters')}
          />

          <MultiSelectFilter
            label={t('catalog.filterStatus')}
            options={(facets?.operationalStatuses ?? []).map((v) => ({ value: v, label: v }))}
            selected={operationalStatuses}
            onChange={setOperationalStatuses}
            clearLabel={t('catalog.resetFilters')}
          />

          <MultiSelectFilter
            label={t('catalog.filterManagedByGroup')}
            options={(facets?.managedByGroups ?? []).map((v) => ({ value: v, label: v }))}
            selected={managedByGroups}
            onChange={setManagedByGroups}
            clearLabel={t('catalog.resetFilters')}
          />

          <div className="flex gap-2">
            <div className="flex-1 min-w-0">
              <MultiSelectFilter
                label={t('catalog.filterItAppOwner')}
                options={(facets?.itApplicationOwners ?? []).map((v) => ({ value: v, label: v }))}
                selected={itApplicationOwners}
                onChange={setItApplicationOwners}
                clearLabel={t('catalog.resetFilters')}
              />
            </div>
            <button
              type="button"
              onClick={resetFilters}
              disabled={!hasActiveFilters}
              className="btn-secondary text-xs px-2.5 shrink-0 cursor-pointer"
              title={t('catalog.resetFilters')}
              aria-label={t('catalog.resetFilters')}
            >
              ×
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-color)] text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none pr-1">
              <input
                type="checkbox"
                checked={effectiveShowUnmonitored}
                disabled={selectedStatuses.includes('UNMONITORED')}
                onChange={(e) => setShowUnmonitored(e.target.checked)}
              />
              <span>{t('catalog.showUnmonitored', { count: metrics.unmonitoredCount })}</span>
            </label>
            <TriStateFilter
              label={t('status.downtime')}
              value={downtimeFilter}
              onChange={setDowntimeFilter}
              count={supervisionCounts.downtime}
              icon={<Clock size={12} aria-hidden="true" />}
              accent="blue"
              labels={triStateLabels}
            />
            <TriStateFilter
              label={t('status.ack')}
              value={ackFilter}
              onChange={setAckFilter}
              count={supervisionCounts.ack}
              icon={<ShieldCheck size={12} aria-hidden="true" />}
              accent="purple"
              labels={triStateLabels}
            />
          </div>
          <span className="text-[var(--text-secondary)]">
            {displayedApps.length} / {supervisionFilteredApps.length}
          </span>
        </div>

        {/* Active filter chips */}
        {hasActiveFilters && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border-color)] text-[11px]">
            {scopeDomainIds.map((v) => (
              <button
                key={`sdom-${v}`}
                type="button"
                onClick={() => removeScopeParam('domainId', v)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
              >
                <span>
                  {t('catalog.filterDomain')}: {v.slice(0, 8)}
                </span>
                <X size={11} />
              </button>
            ))}
            {scopeTeamIds.map((v) => (
              <button
                key={`steam-${v}`}
                type="button"
                onClick={() => removeScopeParam('teamId', v)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
              >
                <span>
                  {t('governance.teams')}: {v.slice(0, 8)}
                </span>
                <X size={11} />
              </button>
            ))}
            {selectedUsedFor.map((v) => (
              <button
                key={`uf-${v}`}
                type="button"
                onClick={() => setSelectedUsedFor((p) => p.filter((x) => x !== v))}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
              >
                <span>
                  {t('catalog.filterEnvironment')}: {v}
                </span>
                <X size={11} />
              </button>
            ))}
            {itDomains.map((v) => (
              <button
                key={`dom-${v}`}
                type="button"
                onClick={() => setItDomains((p) => p.filter((x) => x !== v))}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--border-color)] cursor-pointer"
              >
                <span>
                  {t('catalog.filterDomain')}: {v}
                </span>
                <X size={11} />
              </button>
            ))}
            {businessCriticalities.map((v) => (
              <button
                key={`crit-${v}`}
                type="button"
                onClick={() => setBusinessCriticalities((p) => p.filter((x) => x !== v))}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
              >
                <span>{v}</span>
                <X size={11} />
              </button>
            ))}
            {operationalStatuses.map((v) => (
              <button
                key={`st-${v}`}
                type="button"
                onClick={() => setOperationalStatuses((p) => p.filter((x) => x !== v))}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--border-color)] cursor-pointer"
              >
                <span>
                  {t('catalog.filterStatus')}: {v}
                </span>
                <X size={11} />
              </button>
            ))}
            {selectedStatuses.map((v) => (
              <button
                key={`h-${v}`}
                type="button"
                onClick={() => setSelectedStatuses((p) => p.filter((x) => x !== v))}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--border-color)] cursor-pointer"
              >
                <span>{t(`status.${v}`)}</span>
                <X size={11} />
              </button>
            ))}
            {downtimeFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setDowntimeFilter('all')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-700 dark:text-blue-300 cursor-pointer"
              >
                <span>
                  {t('status.downtime')}:{' '}
                  {downtimeFilter === 'only'
                    ? t('status.supervisionFilterOnly')
                    : t('status.supervisionFilterExclude')}
                </span>
                <X size={11} />
              </button>
            )}
            {ackFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setAckFilter('all')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-700 dark:text-purple-300 cursor-pointer"
              >
                <span>
                  {t('status.ack')}:{' '}
                  {ackFilter === 'only'
                    ? t('status.supervisionFilterOnly')
                    : t('status.supervisionFilterExclude')}
                </span>
                <X size={11} />
              </button>
            )}
            {managedByGroups.map((v) => (
              <button
                key={`mbg-${v}`}
                type="button"
                onClick={() => setManagedByGroups((p) => p.filter((x) => x !== v))}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--border-color)] cursor-pointer"
              >
                <span>
                  {t('catalog.managedByLabel')}: {v}
                </span>
                <X size={11} />
              </button>
            ))}
            {itApplicationOwners.map((v) => (
              <button
                key={`iao-${v}`}
                type="button"
                onClick={() => setItApplicationOwners((p) => p.filter((x) => x !== v))}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--border-color)] cursor-pointer"
              >
                <span>
                  {t('catalog.itAppOwnerLabel')}: {v}
                </span>
                <X size={11} />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Applications Grid */}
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
          {displayedApps.map((app) => {
            const ownerDisplay = app.itApplicationOwner ?? app.ownedBy;
            const managedByDisplay = app.managedByGroup ?? app.supportGroup;
            return (
              <article
                key={app.id}
                className="surface-card p-5 flex flex-col gap-3 hover:border-[var(--accent)]/60 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={`/applications/${app.id}`}
                    className="font-semibold text-base hover:text-[var(--accent)] transition-colors"
                  >
                    {app.name}
                  </Link>
                  {app.snowDeepLink && (
                    <a
                      href={app.snowDeepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--accent)] shrink-0"
                      title={t('common.openInSnow')}
                      aria-label={t('common.openInSnow')}
                    >
                      <ExternalLink size={15} />
                    </a>
                  )}
                </div>

                <div>
                  <HealthBadge
                    status={app.healthStatus}
                    degraded={app.degraded}
                    inDowntime={app.inDowntime}
                    acknowledged={app.acknowledged}
                  />
                </div>

                <p className="text-xs text-[var(--text-secondary)] line-clamp-2 min-h-[2rem]">
                  {app.description ?? '—'}
                </p>

                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {app.itDomain && (
                    <span className="px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] font-medium">
                      {app.itDomain}
                    </span>
                  )}
                  {app.businessCriticality && (
                    <span className="px-2 py-0.5 rounded-md bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                      {app.businessCriticality}
                    </span>
                  )}
                  {!app.canEdit && (
                    <span className="px-2 py-0.5 rounded-md border border-[var(--border-color)] text-[var(--text-secondary)]">
                      {t('common.readOnly')}
                    </span>
                  )}
                </div>

                <div className="text-[11px] text-[var(--text-secondary)] space-y-0.5">
                  {ownerDisplay && (
                    <div>
                      {t('catalog.itAppOwnerLabel')}: {ownerDisplay}
                    </div>
                  )}
                  {managedByDisplay && (
                    <div>
                      {t('catalog.managedByLabel')}: {managedByDisplay}
                    </div>
                  )}
                </div>

                {/* Environment quick chips */}
                <div className="pt-3 mt-auto border-t border-[var(--border-color)] flex flex-wrap gap-2">
                  {app.environments.map((env) => (
                    <Link
                      key={env.id}
                      to={`/environments/${env.id}`}
                      className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-subtle)]"
                    >
                      <Layers size={12} className="text-[var(--text-secondary)]" />
                      <span>{env.usedFor ?? env.environmentType ?? env.name}</span>
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{
                          backgroundColor:
                            env.healthStatus === 'OK'
                              ? 'var(--status-ok)'
                              : env.healthStatus === 'WARNING'
                                ? 'var(--status-warning)'
                                : env.healthStatus === 'CRITICAL'
                                  ? 'var(--status-critical)'
                                  : 'var(--status-unmonitored)',
                        }}
                      />
                    </Link>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
