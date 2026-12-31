import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ExternalLink, Layers } from 'lucide-react';
import type { ApplicationSummary } from '@snow-bam/shared';
import { appendScopeParams, type BreadcrumbScope } from '../../lib/breadcrumbs';
import { HealthBadge } from '../../components/HealthBadge';

interface ApplicationCardProps {
  app: ApplicationSummary;
  scope?: BreadcrumbScope;
}

export function ApplicationCard({ app, scope }: ApplicationCardProps) {
  const { t } = useTranslation();
  const ownerDisplay = app.itApplicationOwner ?? app.ownedBy;
  const managedByDisplay = app.managedByGroup ?? app.supportGroup;
  const appUrl = scope
    ? appendScopeParams(`/applications/${app.id}`, scope)
    : `/applications/${app.id}`;

  return (
    <article className="surface-card p-5 flex flex-col gap-3 hover:border-[var(--accent)]/60 transition-colors">
      <div className="flex items-start justify-between gap-2">
        <Link
          to={appUrl}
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

      <div className="pt-3 mt-auto border-t border-[var(--border-color)] flex flex-wrap gap-2">
        {app.environments.map((env) => (
          <Link
            key={env.id}
            to={
              scope
                ? appendScopeParams(`/environments/${env.id}`, scope)
                : `/environments/${env.id}`
            }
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
}
