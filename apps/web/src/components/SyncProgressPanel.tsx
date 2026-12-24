import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';

export interface SyncProgressDetails {
  phase?:
    | 'starting'
    | 'servicenow_catalog'
    | 'servicenow_graphs'
    | 'centreon_hosts'
    | 'completed'
    | 'failed';
  percent?: number;
  currentStep?: string;
  currentItem?: string;
  snowAppsTotal?: number;
  snowAppsDone?: number;
  snowItemsUpserted?: number;
  snowRelationsUpserted?: number;
  centreonHostsTotal?: number;
  centreonHostsDone?: number;
  centreonServicesCount?: number;
  warnings?: string[];
  durationMs?: number;
}

export interface SyncRunRecord {
  id: string;
  scope: string;
  status: string;
  itemCount: number;
  detailsJson?: SyncProgressDetails | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

interface SyncProgressPanelProps {
  activeRunId?: string | null;
  showWhenIdle?: boolean;
  onCompleted?: (run: SyncRunRecord) => void;
}

const PHASES: Array<{ key: NonNullable<SyncProgressDetails['phase']>; labelKey: string }> = [
  { key: 'servicenow_catalog', labelKey: 'sync.phaseCatalog' },
  { key: 'servicenow_graphs', labelKey: 'sync.phaseGraphs' },
  { key: 'centreon_hosts', labelKey: 'sync.phaseCentreon' },
  { key: 'completed', labelKey: 'sync.phaseDone' },
];

export function SyncProgressPanel({
  activeRunId,
  showWhenIdle = true,
  onCompleted,
}: SyncProgressPanelProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const notifiedRunIds = useRef<Set<string>>(new Set());

  const query = useQuery({
    queryKey: ['admin-sync-latest', activeRunId ?? 'latest'],
    queryFn: () =>
      apiFetch<{ run: SyncRunRecord | null }>(
        activeRunId ? `/api/v1/admin/sync/runs/${activeRunId}` : '/api/v1/admin/sync/latest',
        { passive: true },
      ),
    refetchInterval: (q) => (q.state.data?.run?.status === 'running' ? 1000 : false),
  });

  const run = query.data?.run ?? null;

  useEffect(() => {
    if (!run) return;
    if (run.status === 'running') {
      notifiedRunIds.current.delete(run.id);
      return;
    }
    if (
      (run.status === 'succeeded' || run.status === 'failed') &&
      !notifiedRunIds.current.has(run.id)
    ) {
      notifiedRunIds.current.add(run.id);
      if (run.status === 'succeeded') {
        void queryClient.invalidateQueries({ queryKey: ['applications'] });
        void queryClient.invalidateQueries({ queryKey: ['governance'] });
        void queryClient.invalidateQueries({ queryKey: ['domains-view'] });
      }
      void queryClient.invalidateQueries({ queryKey: ['admin-sync-runs'] });
      onCompleted?.(run);
    }
  }, [run, onCompleted, queryClient]);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const isRunActive = run?.status === 'running';

  useEffect(() => {
    if (!isRunActive) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isRunActive]);

  if (!run) return null;
  if (!showWhenIdle && run.status !== 'running' && !activeRunId) return null;

  const details = run.detailsJson ?? {};
  const isRunning = run.status === 'running';
  const isFailed = run.status === 'failed';
  const isSuccess = run.status === 'succeeded';
  const percent =
    typeof details.percent === 'number'
      ? Math.max(0, Math.min(100, details.percent))
      : isSuccess
        ? 100
        : 0;
  const warnings = Array.isArray(details.warnings) ? details.warnings : [];

  const durationMs =
    details.durationMs ??
    (run.finishedAt
      ? new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()
      : Math.max(0, nowMs - new Date(run.startedAt).getTime()));
  const durationLabel =
    durationMs >= 1000 ? `${(durationMs / 1000).toFixed(1)}s` : `${Math.round(durationMs)}ms`;

  const currentPhaseIdx =
    details.phase === 'completed'
      ? 3
      : details.phase === 'centreon_hosts'
        ? 2
        : details.phase === 'servicenow_graphs'
          ? 1
          : details.phase === 'servicenow_catalog' || details.phase === 'starting'
            ? 0
            : isSuccess
              ? 3
              : -1;

  return (
    <div
      className="surface-card p-4 space-y-3 border-[var(--border-color)]"
      aria-live="polite"
      data-testid="sync-progress-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          {isRunning ? (
            <Loader2 size={16} className="animate-spin text-[var(--accent)]" aria-hidden="true" />
          ) : isFailed ? (
            <XCircle size={16} className="text-[var(--status-critical)]" aria-hidden="true" />
          ) : warnings.length > 0 ? (
            <AlertTriangle size={16} className="text-[var(--status-warning)]" aria-hidden="true" />
          ) : (
            <CheckCircle2 size={16} className="text-[var(--status-ok)]" aria-hidden="true" />
          )}
          <span>
            {isRunning
              ? t('sync.running')
              : isFailed
                ? t('sync.failed')
                : warnings.length > 0
                  ? t('sync.completedWithWarnings')
                  : t('sync.completed')}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs text-[var(--text-secondary)]">
          <span>{durationLabel}</span>
          <span className="font-bold text-[var(--text-primary)]">{percent}%</span>
        </div>
      </div>

      {/* Progress Bar */}
      <div
        className="w-full h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden"
        role="progressbar"
        aria-label={t('sync.colProgress')}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="h-full transition-all duration-300 rounded-full"
          style={{
            width: `${percent}%`,
            backgroundColor: isFailed
              ? 'var(--status-critical)'
              : isSuccess && warnings.length === 0
                ? 'var(--status-ok)'
                : isSuccess && warnings.length > 0
                  ? 'var(--status-warning)'
                  : 'var(--accent)',
          }}
        />
      </div>

      {/* Phase indicators */}
      {run.scope === 'full' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px]">
          {PHASES.map((p, idx) => {
            const done = currentPhaseIdx > idx || (isSuccess && p.key === 'completed');
            const active = isRunning && currentPhaseIdx === idx;
            return (
              <div
                key={p.key}
                className={`px-2 py-1 rounded border text-center truncate ${
                  done
                    ? 'border-[var(--status-ok)]/40 bg-[var(--status-ok-bg)] text-[var(--status-ok)] font-medium'
                    : active
                      ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                      : 'border-[var(--border-color)] text-[var(--text-secondary)]'
                }`}
              >
                {t(p.labelKey)}
              </div>
            );
          })}
        </div>
      )}

      {/* Current step / item */}
      {(details.currentStep || details.currentItem) && (
        <div className="text-xs text-[var(--text-secondary)]">
          <span>{details.currentStep}</span>
          {details.currentItem && (
            <span className="font-medium text-[var(--text-primary)]"> — {details.currentItem}</span>
          )}
        </div>
      )}

      {/* Live Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
        <div className="rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1.5">
          <div className="text-[10px] uppercase text-[var(--text-secondary)]">
            {t('sync.appsCounter')}
          </div>
          <div className="font-semibold">
            {details.snowAppsDone ?? 0} / {details.snowAppsTotal ?? 0}
          </div>
        </div>
        <div className="rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1.5">
          <div className="text-[10px] uppercase text-[var(--text-secondary)]">
            {t('sync.itemsCounter')}
          </div>
          <div className="font-semibold">{details.snowItemsUpserted ?? run.itemCount}</div>
        </div>
        <div className="rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1.5">
          <div className="text-[10px] uppercase text-[var(--text-secondary)]">
            {t('sync.relationsCounter')}
          </div>
          <div className="font-semibold">{details.snowRelationsUpserted ?? 0}</div>
        </div>
        <div className="rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1.5">
          <div className="text-[10px] uppercase text-[var(--text-secondary)]">
            {t('sync.hostsCounter')}
          </div>
          <div className="font-semibold">
            {details.centreonHostsDone ?? 0} / {details.centreonHostsTotal ?? 0}
          </div>
        </div>
        <div className="rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1.5">
          <div className="text-[10px] uppercase text-[var(--text-secondary)]">
            {t('sync.servicesCounter')}
          </div>
          <div className="font-semibold">{details.centreonServicesCount ?? 0}</div>
        </div>
      </div>

      {/* Error message */}
      {isFailed && run.errorMessage && (
        <div className="p-2.5 rounded-lg border border-[var(--status-critical)]/30 bg-[var(--status-critical-bg)] text-xs text-[var(--status-critical)]">
          {run.errorMessage}
        </div>
      )}

      {/* Warnings */}
      {warnings.length > 0 && (
        <div className="p-2.5 rounded-lg border border-[var(--status-warning)]/30 bg-[var(--status-warning-bg)] text-xs text-[var(--status-warning)] space-y-1">
          <div className="font-semibold">
            {t('sync.warningsTitle')} ({warnings.length})
          </div>
          <ul className="list-disc list-inside space-y-0.5 max-h-28 overflow-y-auto">
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
