import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, ExternalLink, Layers, Users } from 'lucide-react';
import { HealthBadge } from '../../components/HealthBadge';
import type { DomainViewItem } from './types';

interface DomainCardProps {
  domain: DomainViewItem;
  visibleApps: DomainViewItem['applications'];
  hiddenCount: number;
  onShowUnmonitored: () => void;
}

export function DomainCard({
  domain,
  visibleApps,
  hiddenCount,
  onShowUnmonitored,
}: DomainCardProps) {
  const { t } = useTranslation();
  const domainAppsUrl = `/?domainId=${encodeURIComponent(domain.id)}`;

  return (
    <article className="surface-card p-5 flex flex-col gap-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-bold truncate">
            <Link to={domainAppsUrl} className="hover:text-[var(--accent)] hover:underline">
              {domain.name}
            </Link>
          </h2>
          {domain.snowItDomainFilter && (
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[var(--text-secondary)] font-medium">
              {domain.snowItDomainFilter}
            </span>
          )}
        </div>
        {domain.description && (
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">{domain.description}</p>
        )}
      </div>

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
                  {tm.appCount} {t('domains.appsCount')} · {tm.memberCount}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold uppercase text-[var(--text-secondary)] flex items-center gap-1">
            <Layers size={12} aria-hidden="true" />
            {t('nav.catalog')} ({visibleApps.length})
          </span>
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={onShowUnmonitored}
              className="text-[var(--text-secondary)] hover:text-[var(--accent)] hover:underline cursor-pointer"
            >
              {t('domains.unmonitoredHidden', { count: hiddenCount })}
            </button>
          )}
        </div>
        {visibleApps.length === 0 ? (
          <div className="text-xs text-[var(--text-secondary)]">
            {hiddenCount > 0
              ? t('domains.unmonitoredHidden', { count: hiddenCount })
              : t('domains.noApps')}
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-color)] rounded-lg border border-[var(--border-color)] max-h-48 overflow-y-auto">
            {visibleApps.map((app) => (
              <div
                key={app.id}
                className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[var(--bg-subtle)]"
              >
                <Link
                  to={`/applications/${app.id}?domainId=${encodeURIComponent(domain.id)}`}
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

      <div className="pt-3 mt-auto border-t border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <Link
          to={domainAppsUrl}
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
  );
}
