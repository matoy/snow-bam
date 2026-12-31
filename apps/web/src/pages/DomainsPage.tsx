import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Clock, FolderKanban, Search, Shield, ShieldCheck, X } from 'lucide-react';
import {
  canAccessGovernancePage,
  matchesSupervisionFilters,
  rollupApplicationHealth,
  type AuthUser,
  type HealthStatus,
  type TriStateFilterValue,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { usePublishBreadcrumbEntities } from '../lib/breadcrumbs';
import { MultiSelectFilter } from '../components/MultiSelectFilter';
import { TriStateFilter } from '../components/TriStateFilter';
import { DomainCard } from '../features/domains/DomainCard';
import { DomainsSummaryTiles } from '../features/domains/DomainsSummaryTiles';
import type { DomainViewItem } from '../features/domains/types';

function recomputeDomainRollup(
  domain: DomainViewItem,
  apps: DomainViewItem['applications'],
): DomainViewItem {
  const counts = {
    total: apps.length,
    ok: 0,
    warning: 0,
    critical: 0,
    unmonitored: 0,
    degraded: 0,
    inDowntime: 0,
  };
  for (const a of apps) {
    if (a.healthStatus === 'OK') counts.ok += 1;
    else if (a.healthStatus === 'WARNING') counts.warning += 1;
    else if (a.healthStatus === 'CRITICAL') counts.critical += 1;
    else counts.unmonitored += 1;
    if (a.degraded) counts.degraded += 1;
    if (a.inDowntime) counts.inDowntime += 1;
  }
  const projectedTeams = domain.teams.map((tm) => ({
    ...tm,
    appCount: apps.filter((a) => (a.teamIds ?? []).includes(tm.id)).length,
  }));
  return {
    ...domain,
    teams: projectedTeams,
    applications: apps,
    health: {
      status: rollupApplicationHealth(apps.map((a) => a.healthStatus)),
      ...counts,
    },
  };
}

export function DomainsPage({ user }: { user: AuthUser }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [showUnmonitored, setShowUnmonitored] = useState(false);
  const [selectedStatuses, setSelectedStatuses] = useState<HealthStatus[]>([]);
  const [selectedUsedFor, setSelectedUsedFor] = useState<string[]>([]);
  const [downtimeFilter, setDowntimeFilter] = useState<TriStateFilterValue>('all');
  const [ackFilter, setAckFilter] = useState<TriStateFilterValue>('all');

  const query = useQuery({
    queryKey: ['domains-view'],
    queryFn: () =>
      apiFetch<{
        domains: DomainViewItem[];
        availableUsedFor?: Array<{ value: string; count: number }>;
      }>('/api/v1/domains'),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

  const allDomains = useMemo(() => query.data?.domains ?? [], [query.data?.domains]);
  const publishBreadcrumb = usePublishBreadcrumbEntities();
  useEffect(() => {
    if (allDomains.length === 0) return;
    const domainsMap: Record<string, string> = {};
    const teamsMap: Record<string, { name: string; domainId: string }> = {};
    for (const d of allDomains) {
      domainsMap[d.id] = d.name;
      for (const tm of d.teams) {
        teamsMap[tm.id] = { name: tm.name, domainId: d.id };
      }
    }
    publishBreadcrumb({ domains: domainsMap, teams: teamsMap });
  }, [allDomains, publishBreadcrumb]);
  const availableUsedFor = useMemo(
    () => query.data?.availableUsedFor ?? [],
    [query.data?.availableUsedFor],
  );
  const usedForOptions = useMemo(
    () =>
      availableUsedFor.map((opt) => ({
        value: opt.value,
        label: `${opt.value} (${opt.count})`,
      })),
    [availableUsedFor],
  );

  const envProjectedDomains = useMemo(() => {
    if (selectedUsedFor.length === 0) return allDomains;
    const targetLower = new Set(selectedUsedFor.map((v) => v.toLowerCase()));
    return allDomains
      .map((d) => {
        const projectedApps = d.applications
          .map((a) => {
            const matchingEnvs = (a.environments ?? []).filter(
              (e) => e.usedFor && targetLower.has(e.usedFor.toLowerCase()),
            );
            if (matchingEnvs.length === 0) return null;
            return {
              ...a,
              healthStatus: rollupApplicationHealth(matchingEnvs.map((e) => e.healthStatus)),
              inDowntime: matchingEnvs.some((e) => e.inDowntime),
              acknowledged: matchingEnvs.some((e) => e.acknowledged),
              degraded: matchingEnvs.some((e) => e.degraded),
              environmentCount: matchingEnvs.length,
              environments: matchingEnvs,
            };
          })
          .filter((a): a is NonNullable<typeof a> => a !== null);
        if (projectedApps.length === 0) return null;
        return recomputeDomainRollup(d, projectedApps);
      })
      .filter((d): d is NonNullable<typeof d> => d !== null);
  }, [allDomains, selectedUsedFor]);

  const supervisionCounts = useMemo(() => {
    const seen = new Map<string, { inDowntime: boolean; acknowledged: boolean }>();
    for (const d of envProjectedDomains) {
      for (const a of d.applications) {
        seen.set(a.id, { inDowntime: a.inDowntime, acknowledged: a.acknowledged });
      }
    }
    let downtime = 0;
    let ack = 0;
    for (const info of seen.values()) {
      if (info.inDowntime) downtime += 1;
      if (info.acknowledged) ack += 1;
    }
    return { downtime, ack };
  }, [envProjectedDomains]);

  const supervisionFilteredDomains = useMemo(() => {
    if (downtimeFilter === 'all' && ackFilter === 'all') return envProjectedDomains;
    return envProjectedDomains
      .map((d) => {
        const filteredApps = d.applications.filter((a) =>
          matchesSupervisionFilters(a, downtimeFilter, ackFilter),
        );
        if (filteredApps.length === 0) return null;
        return recomputeDomainRollup(d, filteredApps);
      })
      .filter((d): d is NonNullable<typeof d> => d !== null);
  }, [envProjectedDomains, downtimeFilter, ackFilter]);

  const metrics = useMemo(() => {
    const uniqueApps = new Map<string, HealthStatus>();
    let totalTeams = 0;
    for (const d of supervisionFilteredDomains) {
      totalTeams += d.teams.length;
      for (const a of d.applications) {
        uniqueApps.set(a.id, a.healthStatus);
      }
    }
    const appStatuses = Array.from(uniqueApps.values());
    return {
      domainsCount: supervisionFilteredDomains.length,
      totalTeams,
      okCount: appStatuses.filter((s) => s === 'OK').length,
      warnCount: appStatuses.filter((s) => s === 'WARNING').length,
      critCount: appStatuses.filter((s) => s === 'CRITICAL').length,
      unmonitoredTotal: appStatuses.filter((s) => s === 'UNMONITORED').length,
    };
  }, [supervisionFilteredDomains]);

  const domains = useMemo(() => {
    const q = search.trim().toLowerCase();
    const hasStatusFilter = selectedStatuses.length > 0;
    return supervisionFilteredDomains
      .map((d) => {
        const filteredApps = hasStatusFilter
          ? d.applications.filter((a) => selectedStatuses.includes(a.healthStatus))
          : showUnmonitored
            ? d.applications
            : d.applications.filter((a) => a.healthStatus !== 'UNMONITORED');
        const hiddenCount = hasStatusFilter ? 0 : d.applications.length - filteredApps.length;
        return { domain: d, filteredApps, hiddenCount };
      })
      .filter(({ domain: d, filteredApps }) => {
        if (hasStatusFilter && filteredApps.length === 0) return false;
        if (!q) return true;
        const hay = [
          d.name,
          d.description ?? '',
          d.snowItDomainFilter ?? '',
          ...d.teams.map((tm) => tm.name),
          ...d.applications.map((a) => a.name),
          ...d.managers.map((m) => `${m.displayName} ${m.email}`),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
  }, [supervisionFilteredDomains, search, selectedStatuses, showUnmonitored]);

  const toggleStatus = (status: HealthStatus) => {
    setSelectedStatuses((prev) =>
      prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status],
    );
  };

  const hasActiveFilters =
    selectedStatuses.length > 0 ||
    selectedUsedFor.length > 0 ||
    downtimeFilter !== 'all' ||
    ackFilter !== 'all' ||
    search.trim() !== '';

  const triStateLabels = {
    all: t('status.supervisionFilterAll'),
    only: t('status.supervisionFilterOnly'),
    exclude: t('status.supervisionFilterExclude'),
  };

  return (
    <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <FolderKanban size={22} />
            {t('domains.title')}
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">{t('domains.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('domains.searchPlaceholder')}
              aria-label={t('common.search')}
              className="input-field pl-9 text-sm w-60"
            />
          </div>
          <div className="min-w-[190px]">
            <MultiSelectFilter
              label={t('domains.envUsedForFilter')}
              options={usedForOptions}
              selected={selectedUsedFor}
              onChange={setSelectedUsedFor}
              clearLabel={t('catalog.resetFilters')}
            />
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs px-2.5 py-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showUnmonitored}
              onChange={(e) => setShowUnmonitored(e.target.checked)}
            />
            <span>{t('domains.showUnmonitored', { count: metrics.unmonitoredTotal })}</span>
          </label>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSelectedStatuses([]);
                setSelectedUsedFor([]);
                setDowntimeFilter('all');
                setAckFilter('all');
              }}
              className="btn-secondary text-xs inline-flex items-center gap-1 cursor-pointer"
            >
              <X size={13} />
              {t('catalog.resetFilters')}
            </button>
          )}
          {canAccessGovernancePage(user) && (
            <Link
              to="/governance"
              className="btn-secondary text-sm inline-flex items-center gap-1.5"
            >
              <Shield size={14} />
              {t('nav.governance')}
            </Link>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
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

      <DomainsSummaryTiles
        primaryLabel={t('nav.domains')}
        primaryCount={metrics.domainsCount}
        secondaryLabel={t('governance.teams')}
        secondaryCount={metrics.totalTeams}
        okCount={metrics.okCount}
        warnCount={metrics.warnCount}
        critCount={metrics.critCount}
        selectedStatuses={selectedStatuses}
        onClearStatuses={() => setSelectedStatuses([])}
        onToggleStatus={toggleStatus}
      />

      {query.isLoading ? (
        <div className="py-12 text-center text-sm text-[var(--text-secondary)]">
          {t('common.loading')}
        </div>
      ) : domains.length === 0 ? (
        <div className="surface-card p-10 text-center text-sm text-[var(--text-secondary)]">
          {t('domains.noDomains')}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {domains.map(({ domain, filteredApps, hiddenCount }) => (
            <DomainCard
              key={domain.id}
              domain={domain}
              visibleApps={filteredApps}
              hiddenCount={hiddenCount}
              onShowUnmonitored={() => setShowUnmonitored(true)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
