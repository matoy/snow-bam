import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  Layers,
  RefreshCw,
} from 'lucide-react';
import type { ApplicationDetail } from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import {
  appendScopeParams,
  extractScopeParams,
  usePublishBreadcrumbEntities,
} from '../lib/breadcrumbs';
import { HealthBadge } from '../components/HealthBadge';

export function ApplicationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const publishBreadcrumb = usePublishBreadcrumbEntities();
  const breadcrumbScope = useMemo(
    () => extractScopeParams(searchParams.toString()),
    [searchParams],
  );
  // Data Interfaces MUST be HIDDEN BY DEFAULT because they are not monitored in Centreon
  const [showDataInterfaces, setShowDataInterfaces] = useState(false);

  const query = useQuery({
    queryKey: ['application', id],
    queryFn: () => apiFetch<ApplicationDetail>(`/api/v1/applications/${id}`),
    enabled: Boolean(id),
  });

  const app = query.data;
  useEffect(() => {
    if (!app) return;
    const domainsMap: Record<string, string> = {};
    const teamsMap: Record<string, { name: string; domainId: string }> = {};
    const envsMap: Record<
      string,
      { name: string; businessAppId: string; businessAppName: string }
    > = {};
    for (const d of app.assignedDomains) domainsMap[d.id] = d.name;
    for (const tm of app.assignedTeams) teamsMap[tm.id] = { name: tm.name, domainId: tm.domainId };
    for (const env of app.environments) {
      envsMap[env.id] = { name: env.name, businessAppId: app.id, businessAppName: app.name };
    }
    publishBreadcrumb({
      domains: domainsMap,
      teams: teamsMap,
      apps: { [app.id]: app.name },
      envs: envsMap,
    });
  }, [app, publishBreadcrumb]);

  const syncMutation = useMutation({
    mutationFn: () => apiFetch(`/api/v1/applications/${id}/sync`, { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['application', id] }),
  });

  if (query.isLoading) {
    return (
      <div className="p-8 text-center text-sm text-[var(--text-secondary)]">
        {t('common.loading')}
      </div>
    );
  }

  if (!app) {
    return (
      <div className="p-8 text-center text-sm text-[var(--status-critical)]">
        {t('appDetail.notFound')}
      </div>
    );
  }

  return (
    <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header card */}
      <div className="surface-card p-6 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2 max-w-3xl">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold">{app.name}</h1>
            <HealthBadge
              status={app.healthStatus}
              degraded={app.degraded}
              inDowntime={app.inDowntime}
              acknowledged={app.acknowledged}
            />
          </div>
          <p className="text-sm text-[var(--text-secondary)]">{app.description ?? '—'}</p>
          <div className="flex flex-wrap gap-3 text-xs text-[var(--text-secondary)]">
            {app.itDomain && (
              <span>
                {t('appDetail.domain')} <strong>{app.itDomain}</strong>
              </span>
            )}
            {app.businessCriticality && (
              <span>
                {t('appDetail.criticality')} <strong>{app.businessCriticality}</strong>
              </span>
            )}
            {app.ownedBy && (
              <span>
                {t('appDetail.owner')} <strong>{app.ownedBy}</strong>
              </span>
            )}
            {app.supportGroup && (
              <span>
                {t('appDetail.support')} <strong>{app.supportGroup}</strong>
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => syncMutation.mutate()}
            disabled={syncMutation.isPending}
            className="btn-secondary inline-flex items-center gap-1.5 text-sm cursor-pointer"
          >
            <RefreshCw size={15} className={syncMutation.isPending ? 'animate-spin' : ''} />
            {t('appDetail.syncCmdb')}
          </button>
          {app.snowDeepLink && (
            <a
              href={app.snowDeepLink}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary inline-flex items-center gap-1.5 text-sm"
            >
              <ExternalLink size={15} />
              {t('common.openInSnow')}
            </a>
          )}
        </div>
      </div>

      {/* Environments (Level 2 -> Level 3 Canvas drill-down) */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Layers size={18} />
          {t('appDetail.environments')}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {app.environments.map((env) => (
            <div key={env.id} className="surface-card p-5 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold">{env.name}</h3>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {env.componentCount} {t('appDetail.components')}
                  </span>
                </div>
                {env.snowDeepLink && (
                  <a
                    href={env.snowDeepLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                    title={t('common.openInSnow')}
                  >
                    <ExternalLink size={14} />
                  </a>
                )}
              </div>

              <HealthBadge
                status={env.healthStatus}
                degraded={env.degraded}
                inDowntime={env.inDowntime}
                acknowledged={env.acknowledged}
              />

              <div className="pt-3 mt-auto border-t border-[var(--border-color)] flex flex-wrap gap-2">
                <Link
                  to={appendScopeParams(`/environments/${env.id}`, breadcrumbScope)}
                  className="btn-primary text-xs flex-1 text-center"
                >
                  {t('appDetail.openDiagram')}
                </Link>
                <Link
                  to={appendScopeParams(`/downtime?envId=${env.id}`, breadcrumbScope)}
                  className="btn-secondary text-xs inline-flex items-center gap-1"
                  title={t('appDetail.scheduleDowntime')}
                >
                  <CalendarClock size={14} />
                </Link>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Data Interfaces — Hidden by default toggle */}
      <section className="surface-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <GitBranch size={16} />
              {t('appDetail.dataInterfaces')} ({app.dataInterfaces.length})
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {t('appDetail.dataInterfacesHint')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowDataInterfaces((v) => !v)}
            className="btn-secondary inline-flex items-center gap-1.5 text-xs cursor-pointer"
          >
            {showDataInterfaces ? <EyeOff size={14} /> : <Eye size={14} />}
            {showDataInterfaces
              ? t('appDetail.hideDataInterfaces')
              : t('appDetail.showDataInterfaces')}
          </button>
        </div>

        {showDataInterfaces && (
          <div
            tabIndex={0}
            role="region"
            aria-label={t('appDetail.dataInterfaces')}
            className="overflow-x-auto border border-[var(--border-color)] rounded-lg"
          >
            <table className="w-full text-sm text-left">
              <thead className="bg-[var(--bg-subtle)] text-xs uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2.5">{t('appDetail.interface')}</th>
                  <th className="px-4 py-2.5">{t('common.direction')}</th>
                  <th className="px-4 py-2.5">{t('appDetail.counterpart')}</th>
                  <th className="px-4 py-2.5">{t('common.description')}</th>
                  <th className="px-4 py-2.5 text-right">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {app.dataInterfaces.map((di) => (
                  <tr key={`${di.sysId}-${di.direction}`}>
                    <th className="px-4 py-2.5 font-medium">{di.name}</th>
                    <td className="px-4 py-2.5">
                      <span className="px-2 py-0.5 rounded-full text-xs bg-[var(--bg-subtle)]">
                        {di.direction === 'inbound'
                          ? t('appDetail.inbound')
                          : t('appDetail.outbound')}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">{di.counterpartAppName ?? '—'}</td>
                    <td className="px-4 py-2.5 text-xs text-[var(--text-secondary)]">
                      {di.description ?? '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {di.snowDeepLink && (
                        <a
                          href={di.snowDeepLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-[var(--accent)] hover:underline"
                        >
                          <ExternalLink size={12} />
                          ServiceNow
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
