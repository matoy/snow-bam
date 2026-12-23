import { useTranslation } from 'react-i18next';
import { RefreshCw, Save } from 'lucide-react';
import type { CentreonConfig, ConnectorMode, ServiceNowConfig } from '@snow-bam/shared';
import { SyncProgressPanel, type SyncRunRecord } from '../../components/SyncProgressPanel';
import { NoAutofillInput } from './NoAutofillInput';
import type { AdminSystemResponse } from './types';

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
                {m === 'mock'
                  ? 'Built-in generic demo dataset (no external API required).'
                  : 'Connect directly to live ServiceNow & Centreon 26.10 APIs.'}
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
                'Connector mode updated',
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
            <RefreshCw size={14} className={syncStarting ? 'animate-spin' : ''} /> Sync Catalog
            &amp; Centreon Now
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
            <div className="p-4 rounded-lg border border-[var(--border-color)] space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={snow.autoSyncEnabled}
                    onChange={(e) => onSnowChange({ ...snow, autoSyncEnabled: e.target.checked })}
                  />
                  {t('admin.snowAutoSync')}
                </label>
                <span className="px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[10px] font-semibold uppercase">
                  {systemData?.scheduler.serviceNow.running
                    ? 'running'
                    : (systemData?.scheduler.serviceNow.lastStatus ?? 'idle')}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <label
                  htmlFor="snow-interval-minutes"
                  className="text-[var(--text-secondary)] flex-1"
                >
                  {t('admin.snowIntervalMinutes')}
                </label>
                <NoAutofillInput
                  id="snow-interval-minutes"
                  name="cfg_snow_scheduler_interval_minutes"
                  type="number"
                  inputMode="numeric"
                  min={5}
                  max={10080}
                  value={snow.catalogSyncIntervalMinutes}
                  onChange={(e) =>
                    onSnowChange({
                      ...snow,
                      catalogSyncIntervalMinutes: Math.max(5, Number(e.target.value) || 240),
                    })
                  }
                  className="input-field w-24 text-xs"
                />
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] space-y-0.5">
                <div>
                  {t('admin.lastRun')}:{' '}
                  {systemData?.scheduler.serviceNow.lastRunAt
                    ? new Date(systemData.scheduler.serviceNow.lastRunAt).toLocaleString()
                    : '—'}
                </div>
                <div>
                  {t('admin.nextRun')}:{' '}
                  {systemData?.scheduler.serviceNow.nextRunAt
                    ? new Date(systemData.scheduler.serviceNow.nextRunAt).toLocaleString()
                    : '—'}
                </div>
                {systemData?.scheduler.serviceNow.lastError && (
                  <div className="text-amber-700 dark:text-amber-300">
                    {systemData.scheduler.serviceNow.lastError}
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 rounded-lg border border-[var(--border-color)] space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={centreon.autoSyncEnabled}
                    onChange={(e) =>
                      onCentreonChange({ ...centreon, autoSyncEnabled: e.target.checked })
                    }
                  />
                  {t('admin.centreonAutoSync')}
                </label>
                <span className="px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[10px] font-semibold uppercase">
                  {systemData?.scheduler.centreon.running
                    ? 'running'
                    : (systemData?.scheduler.centreon.lastStatus ?? 'idle')}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <label
                  htmlFor="centreon-interval-seconds"
                  className="text-[var(--text-secondary)] flex-1"
                >
                  {t('admin.centreonIntervalSeconds')}
                </label>
                <NoAutofillInput
                  id="centreon-interval-seconds"
                  name="cfg_centreon_scheduler_interval_seconds"
                  type="number"
                  inputMode="numeric"
                  min={15}
                  max={86400}
                  value={centreon.pollingIntervalSeconds}
                  onChange={(e) =>
                    onCentreonChange({
                      ...centreon,
                      pollingIntervalSeconds: Math.max(15, Number(e.target.value) || 300),
                    })
                  }
                  className="input-field w-24 text-xs"
                />
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] space-y-0.5">
                <div>
                  {t('admin.lastRun')}:{' '}
                  {systemData?.scheduler.centreon.lastRunAt
                    ? new Date(systemData.scheduler.centreon.lastRunAt).toLocaleString()
                    : '—'}
                </div>
                <div>
                  {t('admin.nextRun')}:{' '}
                  {systemData?.scheduler.centreon.nextRunAt
                    ? new Date(systemData.scheduler.centreon.nextRunAt).toLocaleString()
                    : '—'}
                </div>
                {systemData?.scheduler.centreon.lastError && (
                  <div className="text-amber-700 dark:text-amber-300">
                    {systemData.scheduler.centreon.lastError}
                  </div>
                )}
              </div>
            </div>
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
                        {new Date(run.startedAt).toLocaleString()}
                      </td>
                      <td className="px-3 py-2 uppercase font-medium">{run.scope}</td>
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
                          {run.status}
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
                          ? `${d.snowAppsDone ?? 0}/${d.snowAppsTotal ?? 0} apps · ${d.snowItemsUpserted ?? run.itemCount} CIs · ${d.centreonHostsDone ?? 0} hosts`
                          : `${run.itemCount} items`}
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
