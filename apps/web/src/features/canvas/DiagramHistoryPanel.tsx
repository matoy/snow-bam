import { useInfiniteQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Clock, History, User, X } from 'lucide-react';
import type { DiagramHistoryEntry, DiagramHistoryResponse } from '@snow-bam/shared';
import { apiFetch } from '../../lib/api';
import { formatDateTime } from '../../i18n/format';

interface DiagramHistoryPanelProps {
  envId: string;
  onClose: () => void;
}

const PAGE_SIZE = 50;

function numberMeta(metadata: Record<string, unknown>, key: string): number {
  const value = metadata[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function stringMeta(metadata: Record<string, unknown>, key: string): string {
  const value = metadata[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : '';
}

function describeEntry(
  entry: DiagramHistoryEntry,
  t: TFunction,
): { badge: string; badgeClass: string; summary: string } {
  const meta = entry.metadata ?? {};

  switch (entry.action) {
    case 'diagram.saved': {
      const nodes = numberMeta(meta, 'nodeCount');
      const groups = numberMeta(meta, 'groupCount');
      const notes = numberMeta(meta, 'annotationCount');
      if (meta.wasReset === true) {
        return {
          badge: t('canvas.historyActionReset'),
          badgeClass:
            'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border-red-200 dark:border-red-800',
          summary:
            meta.resetCentreonBindings === true
              ? t('canvas.historyResetWithBindings')
              : t('canvas.historyResetKeepBindings'),
        };
      }
      if (meta.monitoringOverridesUpdated === true) {
        return {
          badge: t('canvas.historyActionMonitoring'),
          badgeClass:
            'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800',
          summary: t('canvas.historySavedSummary', { nodes, groups, notes }),
        };
      }
      return {
        badge: t('canvas.historyActionSaved'),
        badgeClass:
          'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-200 dark:border-blue-800',
        summary: t('canvas.historySavedSummary', { nodes, groups, notes }),
      };
    }
    case 'diagram.third_party_added': {
      const label = stringMeta(meta, 'label') || stringMeta(meta, 'sysId');
      const imported = numberMeta(meta, 'importedChildrenCount');
      const isPool = meta.kind === 'ha_pool';
      return {
        badge: isPool
          ? t('canvas.historyActionThirdPartyPool')
          : t('canvas.historyActionThirdParty'),
        badgeClass:
          'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-200 dark:border-sky-800',
        summary:
          imported > 0
            ? t('canvas.historyThirdPartyWithChildren', { label, count: imported })
            : label,
      };
    }
    case 'diagram.external_added': {
      const label = stringMeta(meta, 'label') || stringMeta(meta, 'nodeKey');
      return {
        badge: t('canvas.historyActionExternal'),
        badgeClass:
          'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
        summary: label,
      };
    }
    case 'diagram.binding_updated': {
      const label = stringMeta(meta, 'label') || stringMeta(meta, 'nodeKey');
      const mode = stringMeta(meta, 'mode') || 'auto';
      const hostName = stringMeta(meta, 'hostName');
      const serviceCount = numberMeta(meta, 'serviceCount');
      let target: string;
      if (mode === 'host' && hostName) {
        target = t('canvas.historyBindingHost', { host: hostName });
      } else if (mode === 'services') {
        target = t('canvas.historyBindingServices', { count: serviceCount });
      } else if (mode === 'none') {
        target = t('canvas.bindingNone');
      } else {
        target = t('canvas.bindingAuto');
      }
      return {
        badge: t('canvas.historyActionBinding'),
        badgeClass:
          'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300 border-violet-200 dark:border-violet-800',
        summary: t('canvas.historyBindingSummary', { label, target }),
      };
    }
    case 'diagram.node_removed': {
      const label = stringMeta(meta, 'label') || stringMeta(meta, 'nodeKey');
      return {
        badge: t('canvas.historyActionRemoved'),
        badgeClass:
          'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200 dark:border-rose-800',
        summary: label,
      };
    }
  }
}

export function DiagramHistoryPanel({ envId, onClose }: DiagramHistoryPanelProps) {
  const { t } = useTranslation();

  const historyQuery = useInfiniteQuery({
    queryKey: ['diagram-history', envId],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      apiFetch<DiagramHistoryResponse>(
        `/api/v1/environments/${envId}/diagram/history?limit=${PAGE_SIZE}&offset=${pageParam}`,
      ),
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.reduce((sum, page) => sum + page.entries.length, 0) : undefined,
  });

  const entries = historyQuery.data?.pages.flatMap((page) => page.entries) ?? [];
  const total = historyQuery.data?.pages[0]?.total ?? 0;

  return (
    <aside
      aria-label={t('canvas.historyTitle')}
      className="w-80 sm:w-96 max-w-full border-l border-[var(--border-color)] bg-[var(--bg-surface)] h-[calc(100vh-8.5rem)] flex flex-col shadow-xl"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border-color)] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <History size={16} className="text-[var(--accent)] shrink-0" />
          <h2 className="font-bold text-sm truncate">{t('canvas.historyTitle')}</h2>
          {historyQuery.isSuccess && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
              {total}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
          aria-label={t('common.close')}
        >
          <X size={16} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {historyQuery.isLoading && (
          <p className="text-xs text-[var(--text-secondary)]">{t('common.loading')}</p>
        )}

        {historyQuery.isError && (
          <div className="space-y-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs">
            <p className="text-red-700 dark:text-red-300">{t('canvas.historyLoadError')}</p>
            <button
              type="button"
              onClick={() => void historyQuery.refetch()}
              className="btn-secondary text-xs cursor-pointer"
            >
              {t('common.retry')}
            </button>
          </div>
        )}

        {historyQuery.isSuccess && entries.length === 0 && (
          <p className="text-xs text-[var(--text-secondary)]">{t('canvas.historyEmpty')}</p>
        )}

        {entries.length > 0 && (
          <ol className="space-y-2.5">
            {entries.map((entry) => {
              const described = describeEntry(entry, t);
              const actor = entry.actorEmail || t('canvas.historySystemActor');
              return (
                <li
                  key={entry.id}
                  className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-page)]/50 p-3 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-semibold ${described.badgeClass}`}
                    >
                      {described.badge}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-[var(--text-secondary)] whitespace-nowrap">
                      <Clock size={10} />
                      {formatDateTime(entry.createdAt)}
                    </span>
                  </div>
                  {described.summary && (
                    <p className="text-xs text-[var(--text-primary)] break-words">
                      {described.summary}
                    </p>
                  )}
                  <div className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)] min-w-0">
                    <User size={11} className="shrink-0" />
                    <span className="truncate" title={actor}>
                      {actor}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {historyQuery.hasNextPage && (
        <div className="p-3 border-t border-[var(--border-color)] shrink-0">
          <button
            type="button"
            disabled={historyQuery.isFetchingNextPage}
            onClick={() => void historyQuery.fetchNextPage()}
            className="btn-secondary w-full text-xs cursor-pointer"
          >
            {historyQuery.isFetchingNextPage ? t('common.loading') : t('canvas.historyLoadMore')}
          </button>
        </div>
      )}
    </aside>
  );
}
