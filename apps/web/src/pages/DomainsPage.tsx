import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Clock,
  ExternalLink,
  FolderKanban,
  Layers,
  Search,
  Shield,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {
  canAccessGovernancePage,
  matchesSupervisionFilters,
  rollupApplicationHealth,
  type AuthUser,
  type HealthStatus,
  type TriStateFilterValue,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { HealthBadge } from '../components/HealthBadge';
import { MultiSelectFilter } from '../components/MultiSelectFilter';
import { TriStateFilter } from '../components/TriStateFilter';

interface DomainEnvSummary {
  id: string;
  name: string;
  usedFor: string | null;
  healthStatus: HealthStatus;
  inDowntime: boolean;
  acknowledged: boolean;
  degraded: boolean;
}

interface DomainViewItem {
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

  // Stage 1: Project domains/apps/health onto selected environment `used_for` values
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

        const counts = {
          total: projectedApps.length,
          ok: 0,
          warning: 0,
          critical: 0,
          unmonitored: 0,
          degraded: 0,
          inDowntime: 0,
        };
        for (const a of projectedApps) {
          if (a.healthStatus === 'OK') counts.ok += 1;
          else if (a.healthStatus === 'WARNING') counts.warning += 1;
          else if (a.healthStatus === 'CRITICAL') counts.critical += 1;
          else counts.unmonitored += 1;
          if (a.degraded) counts.degraded += 1;
          if (a.inDowntime) counts.inDowntime += 1;
        }

        const projectedTeams = d.teams.map((tm) => ({
          ...tm,
          appCount: projectedApps.filter((a) => (a.teamIds ?? []).includes(tm.id)).length,
        }));

        return {
          ...d,
          teams: projectedTeams,
          applications: projectedApps,
          health: {
            status: rollupApplicationHealth(projectedApps.map((a) => a.healthStatus)),
            ...counts,
          },
        };
      })
      .filter((d): d is NonNullable<typeof d> => d !== null);
  }, [allDomains, selectedUsedFor]);

  // Stage 1b: Live Downtime & ACK counts across env-projected apps (before applying them)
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

  // Stage 1c: Apply 3-state Downtime & ACK supervision filters and recompute domain/team rollups
  const supervisionFilteredDomains = useMemo(() => {
    if (downtimeFilter === 'all' && ackFilter === 'all') return envProjectedDomains;
    return envProjectedDomains
      .map((d) => {
        const filteredApps = d.applications.filter((a) =>
          matchesSupervisionFilters(a, downtimeFilter, ackFilter),
        );
        if (filteredApps.length === 0) return null;

        const counts = {
          total: filteredApps.length,
          ok: 0,
          warning: 0,
          critical: 0,
          unmonitored: 0,
          degraded: 0,
          inDowntime: 0,
        };
        for (const a of filteredApps) {
          if (a.healthStatus === 'OK') counts.ok += 1;
          else if (a.healthStatus === 'WARNING') counts.warning += 1;
          else if (a.healthStatus === 'CRITICAL') counts.critical += 1;
          else counts.unmonitored += 1;
          if (a.degraded) counts.degraded += 1;
          if (a.inDowntime) counts.inDowntime += 1;
        }

        const projectedTeams = d.teams.map((tm) => ({
          ...tm,
          appCount: filteredApps.filter((a) => (a.teamIds ?? []).includes(tm.id)).length,
        }));

        return {
          ...d,
          teams: projectedTeams,
          applications: filteredApps,
          health: {
            status: rollupApplicationHealth(filteredApps.map((a) => a.healthStatus)),
            ...counts,
          },
        };
      })
      .filter((d): d is NonNullable<typeof d> => d !== null);
  }, [envProjectedDomains, downtimeFilter, ackFilter]);

  // Stage 2: Summary metrics from projected & supervision-filtered domains (deduplicated by app.id)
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

  // Stage 3: Filter by clickable status tiles & search query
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

      {/* Compact 3-state supervision filter strip (Downtime & ACK) */}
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

      {/* Summary metrics (interactive status filter tiles) */}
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
            <span>{t('nav.domains')}</span>
            {selectedStatuses.length > 0 && (
              <span className="text-[10px] font-medium text-[var(--accent)] normal-case">
                {t('domains.clearStatusFilter')}
              </span>
            )}
          </div>
          <div className="text-xl font-bold">{metrics.domainsCount}</div>
        </button>
        <div className="surface-card px-4 py-3">
          <div className="text-[11px] uppercase text-[var(--text-secondary)]">
            {t('governance.teams')}
          </div>
          <div className="text-xl font-bold">{metrics.totalTeams}</div>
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
          {domains.map(({ domain, filteredApps: visibleDomainApps, hiddenCount }) => (
            <article key={domain.id} className="surface-card p-5 flex flex-col gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold truncate">{domain.name}</h2>
                  {domain.snowItDomainFilter && (
                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[var(--text-secondary)] font-medium">
                      {domain.snowItDomainFilter}
                    </span>
                  )}
                </div>
                {domain.description && (
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {domain.description}
                  </p>
                )}
              </div>

              {/* Health breakdown */}
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="px-2 py-0.5 rounded bg-[var(--bg-subtle)]">
                  <strong>{domain.health.total}</strong> {t('domains.appsCount')}
                </span>
                {domain.health.ok > 0 && (
                  <span className="px-2 py-0.5 rounded bg-[var(--status-ok-bg)] text-[var(--status-ok)]">
                    {domain.health.ok} {t('status.OK')}
                  </span>
                )}
                {domain.health.warning > 0 && (
                  <span className="px-2 py-0.5 rounded bg-[var(--status-warning-bg)] text-[var(--status-warning)]">
                    {domain.health.warning} {t('status.WARNING')}
                  </span>
                )}
                {domain.health.critical > 0 && (
                  <span className="px-2 py-0.5 rounded bg-[var(--status-critical-bg)] text-[var(--status-critical)]">
                    {domain.health.critical} {t('status.CRITICAL')}
                  </span>
                )}
                {domain.health.unmonitored > 0 && (
                  <span className="px-2 py-0.5 rounded bg-[var(--status-unmonitored-bg)] text-[var(--status-unmonitored)]">
                    {domain.health.unmonitored} {t('status.UNMONITORED')}
                  </span>
                )}
              </div>

              {/* Managers */}
              <div className="text-xs">
                <span className="font-semibold text-[var(--text-secondary)]">
                  {t('domains.managers')}:{' '}
                </span>
                {domain.managers.length > 0 ? (
                  <span>{domain.managers.map((m) => m.displayName || m.email).join(', ')}</span>
                ) : (
                  <span className="text-[var(--text-secondary)]">—</span>
                )}
              </div>

              {/* Teams */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase text-[var(--text-secondary)] flex items-center gap-1">
                  <Users size={12} aria-hidden="true" />
                  {t('governance.teams')} ({domain.teams.length})
                </div>
                {domain.teams.length === 0 ? (
                  <div className="text-xs text-[var(--text-secondary)]">{t('domains.noTeams')}</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {domain.teams.map((tm) => (
                      <Link
                        key={tm.id}
                        to={`/?teamId=${encodeURIComponent(tm.id)}`}
                        className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-subtle)]"
                      >
                        <span className="font-medium">{tm.name}</span>
                        <span className="text-[10px] text-[var(--text-secondary)]">
                          {tm.appCount} apps · {tm.memberCount}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              {/* Applications list */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold uppercase text-[var(--text-secondary)] flex items-center gap-1">
                    <Layers size={12} aria-hidden="true" />
                    {t('nav.catalog')} ({visibleDomainApps.length})
                  </span>
                  {hiddenCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowUnmonitored(true)}
                      className="text-[var(--text-secondary)] hover:text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      {t('domains.unmonitoredHidden', { count: hiddenCount })}
                    </button>
                  )}
                </div>
                {visibleDomainApps.length === 0 ? (
                  <div className="text-xs text-[var(--text-secondary)]">
                    {hiddenCount > 0
                      ? t('domains.unmonitoredHidden', { count: hiddenCount })
                      : t('domains.noApps')}
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-color)] rounded-lg border border-[var(--border-color)] max-h-48 overflow-y-auto">
                    {visibleDomainApps.map((app) => (
                      <div
                        key={app.id}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[var(--bg-subtle)]"
                      >
                        <Link
                          to={`/applications/${app.id}`}
                          className="flex items-center gap-2 min-w-0 font-medium hover:text-[var(--accent)]"
                        >
                          <span className="truncate">{app.name}</span>
                          {app.businessCriticality && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                              {app.businessCriticality}
                            </span>
                          )}
                        </Link>
                        <div className="flex items-center gap-2 shrink-0 text-[11px] text-[var(--text-secondary)]">
                          <HealthBadge
                            status={app.healthStatus}
                            degraded={app.degraded}
                            inDowntime={app.inDowntime}
                            acknowledged={app.acknowledged}
                            compact
                          />
                          <span>
                            {app.environmentCount} {t('domains.envsShort')}
                          </span>
                          {app.snowDeepLink && (
                            <a
                              href={app.snowDeepLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:text-[var(--accent)]"
                              title={t('common.openInSnow')}
                              aria-label={t('common.openInSnow')}
                            >
                              <ExternalLink size={12} />
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="pt-3 mt-auto border-t border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2 text-xs">
                <Link
                  to={`/?domainId=${encodeURIComponent(domain.id)}`}
                  className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                >
                  {t('domains.viewInApps')}
                  <ArrowRight size={13} />
                </Link>
                {(domain.canManage || domain.canAssignApps) && (
                  <Link
                    to="/governance"
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
                  >
                    {t('domains.manageDomain')}
                  </Link>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
