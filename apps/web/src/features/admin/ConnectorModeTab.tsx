import { useTranslation } from 'react-i18next';
import { RefreshCw, Save } from 'lucide-react';
import type { CentreonConfig, ConnectorMode, ServiceNowConfig } from '@snow-bam/shared';
import { SyncProgressPanel, type SyncRunRecord } from '../../components/SyncProgressPanel';
import type { AdminSystemResponse } from './types';
import { formatDateTime } from '../../i18n/format';
import { SchedulerCard } from './SchedulerCard';

interface ConnectorModeTabProps {
  mode: ConnectorMode;
  onModeChange: (mode: ConnectorMode) => void;
  snow: ServiceNowConfig | null;
  onSnowChange: (config: ServiceNowConfig) => void;
  centreon: CentreonConfig | null;
  onCentreonChange: (config: CentreonConfig) => void;
  systemData: AdminSystemResponse | undefined;
  syncRuns: SyncRunRecord[];
  activeSyncRunId: string | null;
  syncStarting: boolean;
  onTriggerManualSync: () => void;
  onSaveAndReload: (url: string, body: unknown, okText: string) => Promise<void>;
}

export function ConnectorModeTab({
  mode,
  onModeChange,
  snow,
  onSnowChange,
  centreon,
  onCentreonChange,
  systemData,
  syncRuns,
  activeSyncRunId,
  syncStarting,
  onTriggerManualSync,
  onSaveAndReload,
}: ConnectorModeTabProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-4">
      <div className="surface-card p-6 space-y-4">
        <div className="flex gap-3">
          {(['mock', 'live'] as ConnectorMode[]).map((m) => (
            <label
              key={m}
              className={`p-4 rounded-lg border cursor-pointer flex-1 ${mode === m ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-color)]'}`}
            >
              <input
                type="radio"
                name="connectorMode"
                checked={mode === m}
                onChange={() => onModeChange(m)}
                className="mr-2"
              />
              <strong className="uppercase">{m}</strong>
              <div className="text-xs text-[var(--text-secondary)] mt-1">
                {m === 'mock' ? t('connector.mockHint') : t('connector.liveHint')}
              </div>
            </label>
          ))}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() =>
              void onSaveAndReload(
                '/api/v1/admin/settings/connector-mode',
                { mode },
                t('connector.modeSaved'),
              )
            }
            className="btn-primary text-sm inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save size={14} /> {t('common.save')}
          </button>
          <button
            type="button"
            onClick={onTriggerManualSync}
            disabled={syncStarting}
            className="btn-secondary text-sm inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={14} className={syncStarting ? 'animate-spin' : ''} />{' '}
            {t('connector.syncNow')}
          </button>
        </div>
      </div>

      <SyncProgressPanel activeRunId={activeSyncRunId} showWhenIdle={true} />

      {snow && centreon && (
        <div className="surface-card p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold">{t('admin.schedulerTitle')}</h2>
            <p className="text-xs text-[var(--text-secondary)]">{t('admin.schedulerSubtitle')}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <SchedulerCard
              label={t('admin.snowAutoSync')}
              enabled={snow.autoSyncEnabled}
              onEnabledChange={(autoSyncEnabled) => onSnowChange({ ...snow, autoSyncEnabled })}
              intervalId="snow-interval-minutes"
              intervalName="cfg_snow_scheduler_interval_minutes"
              intervalLabel={t('admin.snowIntervalMinutes')}
              min={5}
              max={10080}
              fallback={240}
              interval={snow.catalogSyncIntervalMinutes}
              onIntervalChange={(catalogSyncIntervalMinutes) =>
                onSnowChange({ ...snow, catalogSyncIntervalMinutes })
              }
              status={systemData?.scheduler.serviceNow}
            />
            <SchedulerCard
              label={t('admin.centreonAutoSync')}
              enabled={centreon.autoSyncEnabled}
              onEnabledChange={(autoSyncEnabled) =>
                onCentreonChange({ ...centreon, autoSyncEnabled })
              }
              intervalId="centreon-interval-seconds"
              intervalName="cfg_centreon_scheduler_interval_seconds"
              intervalLabel={t('admin.centreonIntervalSeconds')}
              min={15}
              max={86400}
              fallback={300}
              interval={centreon.pollingIntervalSeconds}
              onIntervalChange={(pollingIntervalSeconds) =>
                onCentreonChange({ ...centreon, pollingIntervalSeconds })
              }
              status={systemData?.scheduler.centreon}
            />
          </div>

          <button
            type="button"
            onClick={() =>
              void onSaveAndReload(
                '/api/v1/admin/settings/scheduler',
                {
                  serviceNow: {
                    autoSyncEnabled: snow.autoSyncEnabled,
                    catalogSyncIntervalMinutes: snow.catalogSyncIntervalMinutes,
                  },
                  centreon: {
                    autoSyncEnabled: centreon.autoSyncEnabled,
                    pollingIntervalSeconds: centreon.pollingIntervalSeconds,
                  },
                },
                t('admin.schedulerSaved'),
              )
            }
            className="btn-primary text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save size={13} /> {t('admin.saveScheduler')}
          </button>
        </div>
      )}

      {syncRuns.length > 0 && (
        <div className="surface-card p-5 space-y-3">
          <h2 className="text-sm font-semibold">{t('sync.historyTitle')}</h2>
          <div
            tabIndex={0}
            role="region"
            aria-label={t('sync.historyTitle')}
            className="overflow-x-auto border border-[var(--border-color)] rounded-lg"
          >
            <table className="w-full text-xs text-left">
              <thead className="bg-[var(--bg-subtle)] uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-3 py-2">{t('sync.colStarted')}</th>
                  <th className="px-3 py-2">{t('sync.colScope')}</th>
                  <th className="px-3 py-2">{t('sync.colStatus')}</th>
                  <th className="px-3 py-2">{t('sync.colProgress')}</th>
                  <th className="px-3 py-2">{t('sync.colDetails')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {syncRuns.slice(0, 10).map((run) => {
                  const d = run.detailsJson ?? {};
                  return (
                    <tr key={run.id}>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {formatDateTime(run.startedAt)}
                      </td>
                      <td className="px-3 py-2 uppercase font-medium">
                        {t(`runScope.${run.scope}`, run.scope)}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            run.status === 'succeeded'
                              ? 'bg-[var(--status-ok-bg)] text-[var(--status-ok)]'
                              : run.status === 'failed'
                                ? 'bg-[var(--status-critical-bg)] text-[var(--status-critical)]'
                                : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          }`}
                        >
                          {t(`runStatus.${run.status}`, run.status)}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {typeof d.percent === 'number'
                          ? `${d.percent}%`
                          : run.status === 'succeeded'
                            ? '100%'
                            : '—'}
                      </td>
                      <td className="px-3 py-2 text-[var(--text-secondary)]">
                        {run.scope === 'full'
                          ? t('sync.runSummary', {
                              done: d.snowAppsDone ?? 0,
                              total: d.snowAppsTotal ?? 0,
                              items: d.snowItemsUpserted ?? run.itemCount,
                              hosts: d.centreonHostsDone ?? 0,
                            })
                          : t('sync.itemCount', { count: run.itemCount })}
                        {run.errorMessage ? ` (${run.errorMessage})` : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
