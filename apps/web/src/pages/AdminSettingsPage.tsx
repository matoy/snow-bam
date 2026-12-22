import { useEffect, useState, type InputHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, RefreshCw, Save, Settings } from 'lucide-react';
import type {
  CentreonConfig,
  ChangePolicyConfig,
  ConnectorMode,
  DbSnapshotConfig,
  MaskedSecret,
  NotificationConfig,
  OidcConfig,
  OwnerLookupLevel,
  ServiceNowConfig,
  UiBrandingConfig,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { SyncProgressPanel, type SyncRunRecord } from '../components/SyncProgressPanel';
import { AppearanceSettingsTab } from '../components/AppearanceSettingsTab';
import { CmdbSchemaEditor } from '../components/CmdbSchemaEditor';
import { DatabaseSettingsTab } from '../components/DatabaseSettingsTab';

interface AdminSettingsResponse {
  connectorMode: ConnectorMode;
  serviceNow: {
    config: ServiceNowConfig;
    secrets: { password: MaskedSecret; clientSecret: MaskedSecret };
  };
  centreon: {
    config: CentreonConfig;
    secrets: { password: MaskedSecret; apiToken: MaskedSecret };
  };
  oidc: {
    config: OidcConfig;
    redirectUri: string;
    secrets: { clientSecret: MaskedSecret };
  };
  notifications: {
    config: NotificationConfig;
    secrets: {
      smtpPassword: MaskedSecret;
      graphClientSecret: MaskedSecret;
      webhookToken: MaskedSecret;
    };
  };
  changePolicy: ChangePolicyConfig;
  uiBranding: UiBrandingConfig;
  dbSnapshots: DbSnapshotConfig;
}

interface AuditLogRow {
  id: string;
  actorEmail: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  createdAt: string;
}

interface AdminSystemResponse {
  buildInfo: {
    version: string;
    gitSha: string;
    buildDate: string;
    nodeVersion: string;
    startedAt: string;
    uptimeSeconds: number;
  };
  connectorMode: ConnectorMode;
  scheduler: {
    serviceNow: {
      enabled: boolean;
      intervalValue: number;
      intervalUnit: 'minutes';
      running: boolean;
      lastRunAt: string | null;
      lastStatus: 'never' | 'succeeded' | 'failed' | 'skipped';
      lastError: string | null;
      nextRunAt: string | null;
    };
    centreon: {
      enabled: boolean;
      intervalValue: number;
      intervalUnit: 'seconds';
      running: boolean;
      lastRunAt: string | null;
      lastStatus: 'never' | 'succeeded' | 'failed' | 'skipped';
      lastError: string | null;
      nextRunAt: string | null;
    };
    dbSnapshots: {
      enabled: boolean;
      intervalValue: number;
      intervalUnit: 'hours';
      running: boolean;
      lastRunAt: string | null;
      lastStatus: 'never' | 'succeeded' | 'failed' | 'skipped';
      lastError: string | null;
      nextRunAt: string | null;
    };
  };
}

function formatUptime(totalSeconds: number): string {
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

type TabKey =
  'mode' | 'snow' | 'centreon' | 'oidc' | 'notifications' | 'appearance' | 'database' | 'audit';

interface NoAutofillInputProps extends InputHTMLAttributes<HTMLInputElement> {
  lockUntilFocus?: boolean;
}

/**
 * Prevents browsers and password managers from eagerly pre-filling admin configuration fields
 * with the user's saved login credentials.
 */
function NoAutofillInput({
  type = 'text',
  lockUntilFocus = false,
  onFocus,
  onPointerDown,
  ...rest
}: NoAutofillInputProps) {
  const [unlocked, setUnlocked] = useState(!lockUntilFocus);
  return (
    <input
      type={type}
      autoComplete={type === 'password' ? 'new-password' : 'off'}
      aria-autocomplete="none"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      data-lpignore="true"
      data-1p-ignore="true"
      data-bwignore="true"
      data-keeper-ignore="true"
      data-keeper-lock-disabled="true"
      data-form-type="other"
      readOnly={!unlocked}
      onFocus={(e) => {
        if (!unlocked) setUnlocked(true);
        onFocus?.(e);
      }}
      onPointerDown={(e) => {
        if (!unlocked) setUnlocked(true);
        onPointerDown?.(e);
      }}
      {...rest}
    />
  );
}

export function AdminSettingsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<TabKey>('mode');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [activeSyncRunId, setActiveSyncRunId] = useState<string | null>(null);
  const [syncStarting, setSyncStarting] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => apiFetch<AdminSettingsResponse>('/api/v1/admin/settings'),
  });

  const systemQuery = useQuery({
    queryKey: ['admin-system'],
    queryFn: () => apiFetch<AdminSystemResponse>('/api/v1/admin/system'),
    refetchInterval: 15_000,
  });

  const syncRunsQuery = useQuery({
    queryKey: ['admin-sync-runs'],
    queryFn: () => apiFetch<SyncRunRecord[]>('/api/v1/admin/sync/runs'),
    enabled: tab === 'mode',
  });

  const auditQuery = useQuery({
    queryKey: ['admin-audit'],
    queryFn: () => apiFetch<AuditLogRow[]>('/api/v1/admin/audit-logs'),
    enabled: tab === 'audit',
  });

  const [mode, setMode] = useState<ConnectorMode>('mock');
  const [snow, setSnow] = useState<ServiceNowConfig | null>(null);
  const [snowPass, setSnowPass] = useState('');
  const [snowClientSecret, setSnowClientSecret] = useState('');
  const [centreon, setCentreon] = useState<CentreonConfig | null>(null);
  const [centreonPass, setCentreonPass] = useState('');
  const [centreonToken, setCentreonToken] = useState('');
  const [oidc, setOidc] = useState<OidcConfig | null>(null);
  const [oidcSecret, setOidcSecret] = useState('');
  const [notif, setNotif] = useState<NotificationConfig | null>(null);
  const [smtpPass, setSmtpPass] = useState('');
  const [graphSecret, setGraphSecret] = useState('');
  const [webhookToken, setWebhookToken] = useState('');
  const [extraEmailsText, setExtraEmailsText] = useState('');
  const [policy, setPolicy] = useState<ChangePolicyConfig | null>(null);

  useEffect(() => {
    const d = settingsQuery.data;
    if (!d) return;
    setMode(d.connectorMode);
    setSnow(d.serviceNow.config);
    setCentreon(d.centreon.config);
    setOidc(d.oidc.config);
    setNotif(d.notifications.config);
    setExtraEmailsText(d.notifications.config.extraStaticRecipients.join(', '));
    setPolicy(d.changePolicy);
  }, [settingsQuery.data]);

  const showMsg = (ok: boolean, text: string) => setMessage({ ok, text });

  const saveAndReload = async (url: string, body: unknown, okText: string) => {
    setMessage(null);
    try {
      await apiFetch(url, { method: 'PUT', body: JSON.stringify(body) });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-system'] }),
      ]);
      showMsg(true, okText);
    } catch (err) {
      showMsg(false, err instanceof Error ? err.message : 'Save failed');
    }
  };

  const runTest = async (url: string) => {
    setMessage(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(url, { method: 'POST' });
      showMsg(res.ok, res.message);
    } catch (err) {
      showMsg(false, err instanceof Error ? err.message : 'Test failed');
    }
  };

  const triggerManualSync = async () => {
    setMessage(null);
    setSyncStarting(true);
    try {
      const res = await apiFetch<{ ok: boolean; runId: string; alreadyRunning?: boolean }>(
        '/api/v1/admin/sync/catalog',
        { method: 'POST' },
      );
      setActiveSyncRunId(res.runId);
      if (res.alreadyRunning) {
        showMsg(true, t('sync.alreadyRunning'));
      }
      void queryClient.invalidateQueries({ queryKey: ['admin-sync-latest'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-sync-runs'] });
    } catch (err) {
      showMsg(false, err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncStarting(false);
    }
  };

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'mode', label: t('admin.tabMode') },
    { key: 'snow', label: t('admin.tabSnow') },
    { key: 'centreon', label: t('admin.tabCentreon') },
    { key: 'oidc', label: t('admin.tabOidc') },
    { key: 'notifications', label: t('admin.tabNotifications') },
    { key: 'appearance', label: t('admin.tabAppearance') },
    { key: 'database', label: t('admin.tabDatabase') },
    { key: 'audit', label: t('admin.tabAudit') },
  ];

  const data = settingsQuery.data;

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Settings size={22} />
          {t('admin.title')}
        </h1>
        <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5 mt-1">
          <Lock size={12} />
          {t('admin.subtitle')}
        </p>
      </div>

      {/* Version & Build Metadata */}
      {systemQuery.data?.buildInfo && (
        <section
          aria-label={t('admin.versionTitle')}
          className="surface-card px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-[var(--text-secondary)]">
              {t('admin.versionTitle')}:
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-mono font-bold">
              v{systemQuery.data.buildInfo.version}
            </span>
            <span className="text-[var(--text-secondary)]">
              {t('admin.gitSha')}:{' '}
              <code className="font-mono text-[var(--text-primary)]">
                {systemQuery.data.buildInfo.gitSha}
              </code>
            </span>
            <span className="text-[var(--text-secondary)]">
              {t('admin.buildDate')}:{' '}
              <span className="text-[var(--text-primary)]">
                {new Date(systemQuery.data.buildInfo.buildDate).toLocaleString()}
              </span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[var(--text-secondary)]">
            <span>
              {t('admin.nodeVersion')}:{' '}
              <span className="font-mono text-[var(--text-primary)]">
                {systemQuery.data.buildInfo.nodeVersion}
              </span>
            </span>
            <span>
              {t('admin.uptime')}:{' '}
              <span className="text-[var(--text-primary)]">
                {formatUptime(systemQuery.data.buildInfo.uptimeSeconds)}
              </span>
            </span>
            <span className="uppercase px-2 py-0.5 rounded bg-[var(--bg-subtle)] font-semibold text-[var(--text-primary)]">
              {systemQuery.data.connectorMode}
            </span>
          </div>
        </section>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-[var(--border-color)]">
        {tabs.map((tb) => (
          <button
            key={tb.key}
            type="button"
            onClick={() => {
              setTab(tb.key);
              setMessage(null);
              setSnowPass('');
              setSnowClientSecret('');
              setCentreonPass('');
              setCentreonToken('');
              setOidcSecret('');
              setSmtpPass('');
              setGraphSecret('');
              setWebhookToken('');
            }}
            className={`px-3.5 py-2 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
              tab === tb.key
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {message && (
        <div
          role="alert"
          className={`p-3 rounded-lg border text-xs ${
            message.ok
              ? 'bg-[var(--status-ok-bg)] border-[var(--status-ok)]/30 text-[var(--status-ok)]'
              : 'bg-[var(--status-critical-bg)] border-[var(--status-critical)]/30 text-[var(--status-critical)]'
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Mode Tab */}
      {tab === 'mode' && (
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
                    onChange={() => setMode(m)}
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
                  void saveAndReload(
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
                onClick={() => void triggerManualSync()}
                disabled={syncStarting}
                className="btn-secondary text-sm inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={14} className={syncStarting ? 'animate-spin' : ''} /> Sync Catalog
                &amp; Centreon Now
              </button>
            </div>
          </div>

          <SyncProgressPanel activeRunId={activeSyncRunId} showWhenIdle={true} />

          {/* Background Auto-Refresh Scheduler */}
          {snow && centreon && (
            <div className="surface-card p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold">{t('admin.schedulerTitle')}</h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  {t('admin.schedulerSubtitle')}
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-lg border border-[var(--border-color)] space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 font-semibold">
                      <input
                        type="checkbox"
                        checked={snow.autoSyncEnabled}
                        onChange={(e) => setSnow({ ...snow, autoSyncEnabled: e.target.checked })}
                      />
                      {t('admin.snowAutoSync')}
                    </label>
                    <span className="px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[10px] font-semibold uppercase">
                      {systemQuery.data?.scheduler.serviceNow.running
                        ? 'running'
                        : (systemQuery.data?.scheduler.serviceNow.lastStatus ?? 'idle')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-[var(--text-secondary)] flex-1">
                      {t('admin.snowIntervalMinutes')}
                    </label>
                    <NoAutofillInput
                      name="cfg_snow_scheduler_interval_minutes"
                      type="number"
                      inputMode="numeric"
                      min={5}
                      max={10080}
                      value={snow.catalogSyncIntervalMinutes}
                      onChange={(e) =>
                        setSnow({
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
                      {systemQuery.data?.scheduler.serviceNow.lastRunAt
                        ? new Date(systemQuery.data.scheduler.serviceNow.lastRunAt).toLocaleString()
                        : '—'}
                    </div>
                    <div>
                      {t('admin.nextRun')}:{' '}
                      {systemQuery.data?.scheduler.serviceNow.nextRunAt
                        ? new Date(systemQuery.data.scheduler.serviceNow.nextRunAt).toLocaleString()
                        : '—'}
                    </div>
                    {systemQuery.data?.scheduler.serviceNow.lastError && (
                      <div className="text-amber-600 dark:text-amber-300">
                        {systemQuery.data.scheduler.serviceNow.lastError}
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
                          setCentreon({ ...centreon, autoSyncEnabled: e.target.checked })
                        }
                      />
                      {t('admin.centreonAutoSync')}
                    </label>
                    <span className="px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[10px] font-semibold uppercase">
                      {systemQuery.data?.scheduler.centreon.running
                        ? 'running'
                        : (systemQuery.data?.scheduler.centreon.lastStatus ?? 'idle')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-[var(--text-secondary)] flex-1">
                      {t('admin.centreonIntervalSeconds')}
                    </label>
                    <NoAutofillInput
                      name="cfg_centreon_scheduler_interval_seconds"
                      type="number"
                      inputMode="numeric"
                      min={15}
                      max={86400}
                      value={centreon.pollingIntervalSeconds}
                      onChange={(e) =>
                        setCentreon({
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
                      {systemQuery.data?.scheduler.centreon.lastRunAt
                        ? new Date(systemQuery.data.scheduler.centreon.lastRunAt).toLocaleString()
                        : '—'}
                    </div>
                    <div>
                      {t('admin.nextRun')}:{' '}
                      {systemQuery.data?.scheduler.centreon.nextRunAt
                        ? new Date(systemQuery.data.scheduler.centreon.nextRunAt).toLocaleString()
                        : '—'}
                    </div>
                    {systemQuery.data?.scheduler.centreon.lastError && (
                      <div className="text-amber-600 dark:text-amber-300">
                        {systemQuery.data.scheduler.centreon.lastError}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  void saveAndReload(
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

          {(syncRunsQuery.data ?? []).length > 0 && (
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
                    {(syncRunsQuery.data ?? []).slice(0, 10).map((run) => {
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
      )}

      {/* ServiceNow Tab */}
      {tab === 'snow' && snow && (
        <div className="surface-card p-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Instance URL</label>
              <NoAutofillInput
                name="cfg_snow_url"
                className="input-field w-full"
                value={snow.instanceUrl}
                onChange={(e) => setSnow({ ...snow, instanceUrl: e.target.value })}
                placeholder="https://instance.service-now.com"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Auth Mode</label>
              <select
                className="input-field w-full"
                value={snow.authMode}
                onChange={(e) =>
                  setSnow({ ...snow, authMode: e.target.value as ServiceNowConfig['authMode'] })
                }
              >
                <option value="basic">Basic Auth</option>
                <option value="oauth2_client_credentials">OAuth2 Client Credentials</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Custom IT Domain Field</label>
              <NoAutofillInput
                name="cfg_snow_it_domain_field"
                className="input-field w-full"
                value={snow.fields.itDomain}
                onChange={(e) =>
                  setSnow({ ...snow, fields: { ...snow.fields, itDomain: e.target.value } })
                }
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                Custom Business Criticality Field
              </label>
              <NoAutofillInput
                name="cfg_snow_criticality_field"
                className="input-field w-full"
                value={snow.fields.businessCriticality}
                onChange={(e) =>
                  setSnow({
                    ...snow,
                    fields: { ...snow.fields, businessCriticality: e.target.value },
                  })
                }
              />
            </div>
            {snow.authMode === 'basic' ? (
              <>
                <div>
                  <label className="block text-xs font-medium mb-1">Username</label>
                  <NoAutofillInput
                    name="cfg_snow_account"
                    lockUntilFocus
                    className="input-field w-full"
                    value={snow.username}
                    onChange={(e) => setSnow({ ...snow, username: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Password (write-only)</label>
                  <NoAutofillInput
                    name="cfg_snow_secret"
                    type="password"
                    lockUntilFocus
                    className="input-field w-full"
                    value={snowPass}
                    onChange={(e) => setSnowPass(e.target.value)}
                    placeholder={data?.serviceNow.secrets.password.masked ?? 'Enter password'}
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium mb-1">Client ID</label>
                  <NoAutofillInput
                    name="cfg_snow_client_id"
                    lockUntilFocus
                    className="input-field w-full"
                    value={snow.clientId}
                    onChange={(e) => setSnow({ ...snow, clientId: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    Client Secret (write-only)
                  </label>
                  <NoAutofillInput
                    name="cfg_snow_client_secret"
                    type="password"
                    lockUntilFocus
                    className="input-field w-full"
                    value={snowClientSecret}
                    onChange={(e) => setSnowClientSecret(e.target.value)}
                    placeholder={
                      data?.serviceNow.secrets.clientSecret.masked ?? 'Enter client secret'
                    }
                  />
                </div>
              </>
            )}
            <label className="flex items-center gap-2 text-xs md:col-span-2">
              <input
                type="checkbox"
                checked={snow.verifyTls}
                onChange={(e) => setSnow({ ...snow, verifyTls: e.target.checked })}
              />
              Verify TLS certificate (recommended — uncheck only if using a self-signed endpoint
              without a CA cert)
            </label>
            <div className="md:col-span-2 flex flex-wrap items-center gap-4 pt-2 border-t border-[var(--border-color)] text-xs">
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={snow.autoSyncEnabled}
                  onChange={(e) => setSnow({ ...snow, autoSyncEnabled: e.target.checked })}
                />
                {t('admin.snowAutoSync')}
              </label>
              <label className="flex items-center gap-2 text-[var(--text-secondary)]">
                <span>{t('admin.snowIntervalMinutes')}</span>
                <NoAutofillInput
                  name="cfg_snow_sync_interval_minutes"
                  type="number"
                  inputMode="numeric"
                  min={5}
                  max={10080}
                  value={snow.catalogSyncIntervalMinutes}
                  onChange={(e) =>
                    setSnow({
                      ...snow,
                      catalogSyncIntervalMinutes: Math.max(5, Number(e.target.value) || 240),
                    })
                  }
                  className="input-field w-24 text-xs"
                />
              </label>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium mb-1">
                Custom CA Certificate (PEM, optional)
              </label>
              <textarea
                rows={4}
                spellCheck={false}
                className="input-field w-full font-mono text-[11px]"
                value={snow.customCaCertPem}
                onChange={(e) => setSnow({ ...snow, customCaCertPem: e.target.value })}
                placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----"
              />
              <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                Paste your internal/corporate root or intermediate CA certificate to trust
                ServiceNow while keeping TLS verification enabled.
              </p>
            </div>
            <CmdbSchemaEditor snow={snow} onChange={setSnow} />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                void saveAndReload(
                  '/api/v1/admin/settings/servicenow',
                  { config: snow, secrets: { password: snowPass, clientSecret: snowClientSecret } },
                  'ServiceNow settings saved',
                ).then(() => {
                  setSnowPass('');
                  setSnowClientSecret('');
                })
              }
              className="btn-primary text-sm cursor-pointer"
            >
              {t('common.save')}
            </button>
            <button
              type="button"
              onClick={() => void runTest('/api/v1/admin/test/servicenow')}
              className="btn-secondary text-sm cursor-pointer"
            >
              {t('common.test')}
            </button>
          </div>
        </div>
      )}

      {/* Centreon 26.10 Tab */}
      {tab === 'centreon' && centreon && (
        <div className="surface-card p-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Centreon Base URL</label>
              <NoAutofillInput
                name="cfg_centreon_url"
                className="input-field w-full"
                value={centreon.baseUrl}
                onChange={(e) => setCentreon({ ...centreon, baseUrl: e.target.value })}
                placeholder="https://centreon.example.com"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">API Version</label>
              <NoAutofillInput
                name="cfg_centreon_api_version"
                className="input-field w-full"
                value={centreon.apiVersion}
                onChange={(e) => setCentreon({ ...centreon, apiVersion: e.target.value })}
                placeholder="latest or v26.10"
              />
            </div>
            <div className="md:col-span-2 text-xs bg-[var(--bg-subtle)] px-3 py-2 rounded-lg text-[var(--text-secondary)]">
              <strong>Effective API base:</strong>{' '}
              <code>
                {(() => {
                  const base = (centreon.baseUrl || 'https://centreon.example.com').replace(
                    /\/+$/,
                    '',
                  );
                  const ver = (centreon.apiVersion || 'latest').trim().replace(/^\/+|\/+$/g, '');
                  const path = ver.startsWith('api/') ? `/${ver}` : `/api/${ver || 'latest'}`;
                  return base.endsWith('/centreon') ? `${base}${path}` : `${base}/centreon${path}`;
                })()}
              </code>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">API v2 Auth Mode</label>
              <select
                className="input-field w-full"
                value={centreon.authMode}
                onChange={(e) =>
                  setCentreon({
                    ...centreon,
                    authMode: e.target.value as CentreonConfig['authMode'],
                  })
                }
              >
                <option value="api_token">API Token</option>
                <option value="credentials">Username / Password (X-AUTH-TOKEN)</option>
              </select>
            </div>
            {centreon.authMode === 'api_token' ? (
              <div className="md:col-span-2">
                <label className="block text-xs font-medium mb-1">API Token (write-only)</label>
                <NoAutofillInput
                  name="cfg_centreon_token"
                  type="password"
                  lockUntilFocus
                  className="input-field w-full"
                  value={centreonToken}
                  onChange={(e) => setCentreonToken(e.target.value)}
                  placeholder={data?.centreon.secrets.apiToken.masked ?? 'Enter API token'}
                />
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium mb-1">Username</label>
                  <NoAutofillInput
                    name="cfg_centreon_account"
                    lockUntilFocus
                    className="input-field w-full"
                    value={centreon.username}
                    onChange={(e) => setCentreon({ ...centreon, username: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Password (write-only)</label>
                  <NoAutofillInput
                    name="cfg_centreon_secret"
                    type="password"
                    lockUntilFocus
                    className="input-field w-full"
                    value={centreonPass}
                    onChange={(e) => setCentreonPass(e.target.value)}
                    placeholder={data?.centreon.secrets.password.masked ?? 'Enter password'}
                  />
                </div>
              </>
            )}
            <label className="flex items-center gap-2 text-xs md:col-span-2">
              <input
                type="checkbox"
                checked={centreon.verifyTls}
                onChange={(e) => setCentreon({ ...centreon, verifyTls: e.target.checked })}
              />
              Verify TLS certificate (recommended — uncheck only if using a self-signed endpoint
              without a CA cert)
            </label>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium mb-1">
                Custom CA Certificate (PEM, optional)
              </label>
              <textarea
                rows={4}
                spellCheck={false}
                className="input-field w-full font-mono text-[11px]"
                value={centreon.customCaCertPem}
                onChange={(e) => setCentreon({ ...centreon, customCaCertPem: e.target.value })}
                placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----"
              />
              <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                Paste your internal/corporate root or intermediate CA certificate to trust Centreon
                while keeping TLS verification enabled.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs md:col-span-2">
              <input
                type="checkbox"
                checked={centreon.downtimeSuppressesCritical}
                onChange={(e) =>
                  setCentreon({ ...centreon, downtimeSuppressesCritical: e.target.checked })
                }
              />
              Suppress CRITICAL status escalation for components currently in Centreon downtime
            </label>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium mb-1">
                Deep Link Template (optional)
              </label>
              <NoAutofillInput
                name="cfg_centreon_deep_link"
                className="input-field w-full font-mono text-[11px]"
                value={centreon.deepLinkTemplate}
                onChange={(e) => setCentreon({ ...centreon, deepLinkTemplate: e.target.value })}
                placeholder="Leave blank for built-in Centreon 26.10 Resources Status link"
              />
              <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                When blank, Snow-BAM builds a native Centreon 26.10 Resources Status link filtering{' '}
                <code>h.name:&lt;hostName&gt;</code> and opening the host Services/Alerts drawer
                (bypassing browser-cached filters). Placeholders: <code>{'{baseUrl}'}</code>,{' '}
                <code>{'{hostName}'}</code>, <code>{'{hostId}'}</code>, <code>{'{serviceId}'}</code>
                , <code>{'{serviceName}'}</code>.
              </p>
            </div>
            <div className="md:col-span-2 flex flex-wrap items-center gap-4 pt-2 border-t border-[var(--border-color)] text-xs">
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={centreon.autoSyncEnabled}
                  onChange={(e) => setCentreon({ ...centreon, autoSyncEnabled: e.target.checked })}
                />
                {t('admin.centreonAutoSync')}
              </label>
              <label className="flex items-center gap-2 text-[var(--text-secondary)]">
                <span>{t('admin.centreonIntervalSeconds')}</span>
                <NoAutofillInput
                  name="cfg_centreon_sync_interval_seconds"
                  type="number"
                  inputMode="numeric"
                  min={15}
                  max={86400}
                  value={centreon.pollingIntervalSeconds}
                  onChange={(e) =>
                    setCentreon({
                      ...centreon,
                      pollingIntervalSeconds: Math.max(15, Number(e.target.value) || 300),
                    })
                  }
                  className="input-field w-24 text-xs"
                />
              </label>
              <label className="flex items-center gap-2 text-[var(--text-secondary)]">
                <span>{t('admin.centreonSyncConcurrency')}</span>
                <NoAutofillInput
                  name="cfg_centreon_sync_concurrency"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={16}
                  value={centreon.syncConcurrency ?? 8}
                  onChange={(e) =>
                    setCentreon({
                      ...centreon,
                      syncConcurrency: Math.min(16, Math.max(1, Number(e.target.value) || 8)),
                    })
                  }
                  className="input-field w-20 text-xs"
                />
                <span className="text-[11px] opacity-75">(1–16)</span>
              </label>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                void saveAndReload(
                  '/api/v1/admin/settings/centreon',
                  {
                    config: centreon,
                    secrets: { password: centreonPass, apiToken: centreonToken },
                  },
                  'Centreon settings saved',
                ).then(() => {
                  setCentreonPass('');
                  setCentreonToken('');
                })
              }
              className="btn-primary text-sm cursor-pointer"
            >
              {t('common.save')}
            </button>
            <button
              type="button"
              onClick={() => void runTest('/api/v1/admin/test/centreon')}
              className="btn-secondary text-sm cursor-pointer"
            >
              {t('common.test')}
            </button>
          </div>
        </div>
      )}

      {/* Entra OIDC Tab */}
      {tab === 'oidc' && oidc && (
        <form
          autoComplete="off"
          onSubmit={(e) => e.preventDefault()}
          className="surface-card p-6 space-y-4"
        >
          <div className="text-xs bg-[var(--bg-subtle)] p-3 rounded-lg">
            <strong>Redirect URI:</strong> <code>{data?.oidc.redirectUri}</code>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="flex items-center gap-2 text-sm md:col-span-2">
              <input
                type="checkbox"
                checked={oidc.enabled}
                onChange={(e) => setOidc({ ...oidc, enabled: e.target.checked })}
              />
              Enable Microsoft Entra ID OIDC SSO
            </label>
            <div>
              <label className="block text-xs font-medium mb-1">Entra Tenant ID</label>
              <NoAutofillInput
                name="cfg_oidc_tenant"
                lockUntilFocus
                className="input-field w-full"
                value={oidc.tenantId}
                onChange={(e) => setOidc({ ...oidc, tenantId: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Client ID</label>
              <NoAutofillInput
                name="cfg_oidc_client"
                lockUntilFocus
                className="input-field w-full"
                value={oidc.clientId}
                onChange={(e) => setOidc({ ...oidc, clientId: e.target.value })}
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium mb-1">Client Secret (write-only)</label>
              <NoAutofillInput
                name="cfg_oidc_secret"
                type="password"
                lockUntilFocus
                className="input-field w-full"
                value={oidcSecret}
                onChange={(e) => setOidcSecret(e.target.value)}
                placeholder={data?.oidc.secrets.clientSecret.masked ?? 'Enter client secret'}
              />
            </div>
            <label className="flex items-center gap-2 text-xs md:col-span-2">
              <input
                type="checkbox"
                checked={oidc.breakGlassLocalEnabled}
                onChange={(e) => setOidc({ ...oidc, breakGlassLocalEnabled: e.target.checked })}
              />
              Keep break-glass local admin enabled (cannot be disabled until an Entra Global Admin
              exists)
            </label>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                void saveAndReload(
                  '/api/v1/admin/settings/oidc',
                  { config: oidc, secrets: { clientSecret: oidcSecret } },
                  'OIDC settings saved',
                ).then(() => setOidcSecret(''))
              }
              className="btn-primary text-sm cursor-pointer"
            >
              {t('common.save')}
            </button>
            <button
              type="button"
              onClick={() => void runTest('/api/v1/admin/test/oidc')}
              className="btn-secondary text-sm cursor-pointer"
            >
              Test Discovery
            </button>
          </div>
        </form>
      )}

      {/* Notifications & CHG Policy Tab */}
      {tab === 'notifications' && notif && policy && (
        <div className="space-y-6">
          <div className="surface-card p-6 space-y-4">
            <h2 className="font-semibold text-base">Change &amp; Downtime Policy</h2>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={policy.requireApprovedChg}
                onChange={(e) => setPolicy({ ...policy, requireApprovedChg: e.target.checked })}
              />
              {t('admin.requireApprovedChg')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={policy.alwaysRequireSafeguard}
                onChange={(e) => setPolicy({ ...policy, alwaysRequireSafeguard: e.target.checked })}
              />
              {t('admin.alwaysRequireSafeguard')}
            </label>
            <button
              type="button"
              onClick={() =>
                void saveAndReload(
                  '/api/v1/admin/settings/change-policy',
                  policy,
                  'Change policy saved',
                )
              }
              className="btn-primary text-xs cursor-pointer"
            >
              {t('common.save')} Policy
            </button>
          </div>

          <form
            autoComplete="off"
            onSubmit={(e) => e.preventDefault()}
            className="surface-card p-6 space-y-4"
          >
            <label className="flex items-center gap-2 font-semibold text-base">
              <input
                type="checkbox"
                checked={notif.enabled}
                onChange={(e) => setNotif({ ...notif, enabled: e.target.checked })}
              />
              {t('admin.masterNotify')}
            </label>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium mb-1">{t('admin.ownerLevel')}</label>
                <select
                  className="input-field w-full md:max-w-md"
                  value={notif.ownerLookupLevel}
                  onChange={(e) =>
                    setNotif({ ...notif, ownerLookupLevel: e.target.value as OwnerLookupLevel })
                  }
                >
                  <option value="business_app">Business Application</option>
                  <option value="business_service">Business Service (Environment)</option>
                  <option value="business_service_then_app">
                    Business Service → Business App fallback
                  </option>
                  <option value="business_app_then_service">
                    Business App → Business Service fallback
                  </option>
                </select>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="flex items-center justify-between text-xs font-medium mb-1 gap-2">
                    <span>{t('admin.ownerFieldBusinessApp')}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                        notif.ownerLookupLevel === 'business_app' ||
                        notif.ownerLookupLevel === 'business_app_then_service'
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : notif.ownerLookupLevel === 'business_service_then_app'
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {notif.ownerLookupLevel === 'business_app' ||
                      notif.ownerLookupLevel === 'business_app_then_service'
                        ? t('admin.ownerRolePrimary')
                        : notif.ownerLookupLevel === 'business_service_then_app'
                          ? t('admin.ownerRoleFallback')
                          : t('admin.ownerRoleUnused')}
                    </span>
                  </label>
                  <NoAutofillInput
                    name="cfg_notif_owner_field_ba"
                    className="input-field w-full"
                    value={notif.ownerSnowFieldBusinessApp}
                    onChange={(e) =>
                      setNotif({ ...notif, ownerSnowFieldBusinessApp: e.target.value })
                    }
                    placeholder="it_application_owner"
                  />
                </div>
                <div>
                  <label className="flex items-center justify-between text-xs font-medium mb-1 gap-2">
                    <span>{t('admin.ownerFieldBusinessService')}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                        notif.ownerLookupLevel === 'business_service' ||
                        notif.ownerLookupLevel === 'business_service_then_app'
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : notif.ownerLookupLevel === 'business_app_then_service'
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {notif.ownerLookupLevel === 'business_service' ||
                      notif.ownerLookupLevel === 'business_service_then_app'
                        ? t('admin.ownerRolePrimary')
                        : notif.ownerLookupLevel === 'business_app_then_service'
                          ? t('admin.ownerRoleFallback')
                          : t('admin.ownerRoleUnused')}
                    </span>
                  </label>
                  <NoAutofillInput
                    name="cfg_notif_owner_field_bs"
                    className="input-field w-full"
                    value={notif.ownerSnowFieldBusinessService}
                    onChange={(e) =>
                      setNotif({ ...notif, ownerSnowFieldBusinessService: e.target.value })
                    }
                    placeholder="owned_by"
                  />
                </div>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                {t('admin.ownerFieldHint')}
              </p>
            </div>

            <div className="space-y-2 border-t border-[var(--border-color)] pt-3">
              <div className="text-xs font-semibold uppercase text-[var(--text-secondary)]">
                {t('admin.notifyRecipients')}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={notif.notifySnowItOwner}
                    onChange={(e) => setNotif({ ...notif, notifySnowItOwner: e.target.checked })}
                  />
                  {t('admin.notifyOwner')}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={notif.notifyTeamManagers}
                    onChange={(e) => setNotif({ ...notif, notifyTeamManagers: e.target.checked })}
                  />
                  {t('admin.notifyTeamManagers')}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={notif.notifyDomainManagers}
                    onChange={(e) => setNotif({ ...notif, notifyDomainManagers: e.target.checked })}
                  />
                  {t('admin.notifyDomainManagers')}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={notif.notifyTeamEditors}
                    onChange={(e) => setNotif({ ...notif, notifyTeamEditors: e.target.checked })}
                  />
                  {t('admin.notifyTeamEditors')}
                </label>
                <label className="flex items-center gap-2 sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={notif.notifyBusinessServiceStakeholders}
                    onChange={(e) =>
                      setNotif({ ...notif, notifyBusinessServiceStakeholders: e.target.checked })
                    }
                  />
                  {t('admin.notifyStakeholders')}
                </label>
              </div>
              <div className="max-w-sm">
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  {t('admin.stakeholdersField')}
                </label>
                <NoAutofillInput
                  name="cfg_notif_stakeholders_field"
                  className="input-field w-full text-xs"
                  value={notif.stakeholdersSnowField}
                  onChange={(e) => setNotif({ ...notif, stakeholdersSnowField: e.target.value })}
                  placeholder="stakeholders"
                />
              </div>
              <NoAutofillInput
                name="cfg_notif_extra_recipients"
                className="input-field w-full text-xs mt-2"
                value={extraEmailsText}
                onChange={(e) => setExtraEmailsText(e.target.value)}
                placeholder="Extra static emails (comma separated, e.g. cab@example.com)"
              />
            </div>

            {/* Channels */}
            <div className="space-y-3 border-t border-[var(--border-color)] pt-3 text-xs">
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={notif.inAppEnabled}
                  onChange={(e) => setNotif({ ...notif, inAppEnabled: e.target.checked })}
                />
                In-App Notifications (Bell drawer)
              </label>

              {/* SMTP */}
              <div className="p-3 rounded-lg border border-[var(--border-color)] space-y-2">
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={notif.smtp.enabled}
                    onChange={(e) =>
                      setNotif({ ...notif, smtp: { ...notif.smtp, enabled: e.target.checked } })
                    }
                  />
                  SMTP Email
                </label>
                {notif.smtp.enabled && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <NoAutofillInput
                      name="cfg_smtp_host"
                      lockUntilFocus
                      className="input-field"
                      placeholder="SMTP host"
                      value={notif.smtp.host}
                      onChange={(e) =>
                        setNotif({ ...notif, smtp: { ...notif.smtp, host: e.target.value } })
                      }
                    />
                    <NoAutofillInput
                      name="cfg_smtp_port"
                      type="number"
                      className="input-field"
                      placeholder="Port"
                      value={notif.smtp.port}
                      onChange={(e) =>
                        setNotif({
                          ...notif,
                          smtp: { ...notif.smtp, port: Number(e.target.value) || 587 },
                        })
                      }
                    />
                    <NoAutofillInput
                      name="cfg_smtp_secret"
                      type="password"
                      lockUntilFocus
                      className="input-field"
                      placeholder={
                        data?.notifications.secrets.smtpPassword.masked ?? 'SMTP password'
                      }
                      value={smtpPass}
                      onChange={(e) => setSmtpPass(e.target.value)}
                    />
                  </div>
                )}
              </div>

              {/* Microsoft Graph API M365 */}
              <div className="p-3 rounded-lg border border-[var(--border-color)] space-y-2">
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={notif.graphApiM365.enabled}
                    onChange={(e) =>
                      setNotif({
                        ...notif,
                        graphApiM365: { ...notif.graphApiM365, enabled: e.target.checked },
                      })
                    }
                  />
                  Microsoft Graph API (M365 sendMail)
                </label>
                {notif.graphApiM365.enabled && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    <NoAutofillInput
                      name="cfg_graph_tenant"
                      lockUntilFocus
                      className="input-field"
                      placeholder="Tenant ID"
                      value={notif.graphApiM365.tenantId}
                      onChange={(e) =>
                        setNotif({
                          ...notif,
                          graphApiM365: { ...notif.graphApiM365, tenantId: e.target.value },
                        })
                      }
                    />
                    <NoAutofillInput
                      name="cfg_graph_client"
                      lockUntilFocus
                      className="input-field"
                      placeholder="Client ID"
                      value={notif.graphApiM365.clientId}
                      onChange={(e) =>
                        setNotif({
                          ...notif,
                          graphApiM365: { ...notif.graphApiM365, clientId: e.target.value },
                        })
                      }
                    />
                    <NoAutofillInput
                      name="cfg_graph_sender"
                      lockUntilFocus
                      className="input-field"
                      placeholder="Sender UPN (noreply@example.com)"
                      value={notif.graphApiM365.senderUpn}
                      onChange={(e) =>
                        setNotif({
                          ...notif,
                          graphApiM365: { ...notif.graphApiM365, senderUpn: e.target.value },
                        })
                      }
                    />
                    <NoAutofillInput
                      name="cfg_graph_secret"
                      type="password"
                      lockUntilFocus
                      className="input-field"
                      placeholder={
                        data?.notifications.secrets.graphClientSecret.masked ?? 'Client Secret'
                      }
                      value={graphSecret}
                      onChange={(e) => setGraphSecret(e.target.value)}
                    />
                  </div>
                )}
              </div>

              {/* Webhook */}
              <div className="p-3 rounded-lg border border-[var(--border-color)] space-y-2">
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={notif.webhook.enabled}
                    onChange={(e) =>
                      setNotif({
                        ...notif,
                        webhook: { ...notif.webhook, enabled: e.target.checked },
                      })
                    }
                  />
                  HTTP Webhook (Teams / Slack / Power Automate)
                </label>
                {notif.webhook.enabled && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <NoAutofillInput
                      name="cfg_webhook_url"
                      className="input-field md:col-span-2"
                      placeholder="https://webhook.example.com/hook"
                      value={notif.webhook.url}
                      onChange={(e) =>
                        setNotif({ ...notif, webhook: { ...notif.webhook, url: e.target.value } })
                      }
                    />
                    <select
                      className="input-field"
                      value={notif.webhook.format}
                      onChange={(e) =>
                        setNotif({
                          ...notif,
                          webhook: {
                            ...notif.webhook,
                            format: e.target.value as 'generic' | 'teams' | 'slack',
                          },
                        })
                      }
                    >
                      <option value="generic">Generic JSON</option>
                      <option value="teams">Teams</option>
                      <option value="slack">Slack</option>
                    </select>
                  </div>
                )}
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const extras = extraEmailsText
                    .split(',')
                    .map((s) => s.trim())
                    .filter((s) => s.includes('@'));
                  void saveAndReload(
                    '/api/v1/admin/settings/notifications',
                    {
                      config: { ...notif, extraStaticRecipients: extras },
                      secrets: {
                        smtpPassword: smtpPass,
                        graphClientSecret: graphSecret,
                        webhookToken,
                      },
                    },
                    'Notification settings saved',
                  ).then(() => {
                    setSmtpPass('');
                    setGraphSecret('');
                    setWebhookToken('');
                  });
                }}
                className="btn-primary text-sm cursor-pointer"
              >
                {t('common.save')}
              </button>
              <button
                type="button"
                onClick={() => void runTest('/api/v1/admin/test/notification')}
                className="btn-secondary text-sm cursor-pointer"
              >
                Send Test
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Appearance & Themes Tab */}
      {tab === 'appearance' && data?.uiBranding && (
        <AppearanceSettingsTab
          initialConfig={data.uiBranding}
          onSaved={() => void queryClient.invalidateQueries({ queryKey: ['admin-settings'] })}
          onMessage={showMsg}
        />
      )}

      {/* Database Backup & Snapshots Tab */}
      {tab === 'database' && data?.dbSnapshots && (
        <DatabaseSettingsTab
          initialConfig={data.dbSnapshots}
          schedulerInfo={systemQuery.data?.scheduler.dbSnapshots}
          onMessage={showMsg}
        />
      )}

      {/* Audit Log Tab */}
      {tab === 'audit' && (
        <div
          tabIndex={0}
          role="region"
          aria-label={t('admin.tabAudit')}
          className="surface-card overflow-x-auto"
        >
          <table className="w-full text-xs text-left">
            <thead className="bg-[var(--bg-subtle)] uppercase text-[var(--text-secondary)]">
              <tr>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Actor</th>
                <th className="px-4 py-2.5">Action</th>
                <th className="px-4 py-2.5">Target</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-color)]">
              {(auditQuery.data ?? []).map((row) => (
                <tr key={row.id}>
                  <td className="px-4 py-2 whitespace-nowrap">
                    {new Date(row.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-2">{row.actorEmail ?? 'system'}</td>
                  <th className="px-4 py-2 font-mono font-medium">{row.action}</th>
                  <td className="px-4 py-2">
                    {row.targetType} {row.targetId ? `(${row.targetId})` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
