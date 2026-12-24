import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Settings } from 'lucide-react';
import type {
  CentreonConfig,
  ChangePolicyConfig,
  ConnectorMode,
  NotificationConfig,
  OidcConfig,
  ServiceNowConfig,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { useToast } from '../lib/toast-context';
import type { SyncRunRecord } from '../components/SyncProgressPanel';
import { AppearanceSettingsTab } from '../components/AppearanceSettingsTab';
import { DatabaseSettingsTab } from '../components/DatabaseSettingsTab';
import { ConnectorModeTab } from '../features/admin/ConnectorModeTab';
import { ServiceNowSettingsTab } from '../features/admin/ServiceNowSettingsTab';
import { CentreonSettingsTab } from '../features/admin/CentreonSettingsTab';
import { OidcSettingsTab } from '../features/admin/OidcSettingsTab';
import { NotificationsSettingsTab } from '../features/admin/NotificationsSettingsTab';
import { AuditLogsTab } from '../features/admin/AuditLogsTab';
import {
  formatUptime,
  type AdminSettingsResponse,
  type AdminSystemResponse,
  type AuditLogRow,
  type TabKey,
} from '../features/admin/types';
import { formatDateTime } from '../i18n/format';

export function AdminSettingsPage() {
  const { t } = useTranslation();
  const { showToast } = useToast();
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
    queryFn: () => apiFetch<AdminSystemResponse>('/api/v1/admin/system', { passive: true }),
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
  const [prevSettingsData, setPrevSettingsData] = useState<AdminSettingsResponse | undefined>(
    undefined,
  );

  if (settingsQuery.data && settingsQuery.data !== prevSettingsData) {
    const d = settingsQuery.data;
    setPrevSettingsData(d);
    setMode(d.connectorMode);
    setSnow(d.serviceNow.config);
    setCentreon(d.centreon.config);
    setOidc(d.oidc.config);
    setNotif(d.notifications.config);
    setExtraEmailsText(d.notifications.config.extraStaticRecipients.join(', '));
    setPolicy(d.changePolicy);
  }

  const showMsg = (ok: boolean, text: string) => {
    setMessage({ ok, text });
    showToast(ok ? 'success' : 'error', text);
  };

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
                {formatDateTime(systemQuery.data.buildInfo.buildDate)}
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

      {tab === 'mode' && (
        <ConnectorModeTab
          mode={mode}
          onModeChange={setMode}
          snow={snow}
          onSnowChange={setSnow}
          centreon={centreon}
          onCentreonChange={setCentreon}
          systemData={systemQuery.data}
          syncRuns={syncRunsQuery.data ?? []}
          activeSyncRunId={activeSyncRunId}
          syncStarting={syncStarting}
          onTriggerManualSync={() => void triggerManualSync()}
          onSaveAndReload={saveAndReload}
        />
      )}

      {tab === 'snow' && snow && (
        <ServiceNowSettingsTab
          snow={snow}
          onSnowChange={setSnow}
          snowPass={snowPass}
          onSnowPassChange={setSnowPass}
          snowClientSecret={snowClientSecret}
          onSnowClientSecretChange={setSnowClientSecret}
          secrets={data?.serviceNow.secrets}
          onSaveAndReload={saveAndReload}
          onRunTest={runTest}
        />
      )}

      {tab === 'centreon' && centreon && (
        <CentreonSettingsTab
          centreon={centreon}
          onCentreonChange={setCentreon}
          centreonPass={centreonPass}
          onCentreonPassChange={setCentreonPass}
          centreonToken={centreonToken}
          onCentreonTokenChange={setCentreonToken}
          secrets={data?.centreon.secrets}
          onSaveAndReload={saveAndReload}
          onRunTest={runTest}
        />
      )}

      {tab === 'oidc' && oidc && (
        <OidcSettingsTab
          oidc={oidc}
          onOidcChange={setOidc}
          oidcSecret={oidcSecret}
          onOidcSecretChange={setOidcSecret}
          oidcMeta={data?.oidc}
          onSaveAndReload={saveAndReload}
          onRunTest={runTest}
        />
      )}

      {tab === 'notifications' && notif && policy && (
        <NotificationsSettingsTab
          policy={policy}
          onPolicyChange={setPolicy}
          notif={notif}
          onNotifChange={setNotif}
          extraEmailsText={extraEmailsText}
          onExtraEmailsTextChange={setExtraEmailsText}
          smtpPass={smtpPass}
          onSmtpPassChange={setSmtpPass}
          graphSecret={graphSecret}
          onGraphSecretChange={setGraphSecret}
          webhookToken={webhookToken}
          onWebhookTokenChange={setWebhookToken}
          secrets={data?.notifications.secrets}
          onSaveAndReload={saveAndReload}
          onRunTest={runTest}
        />
      )}

      {tab === 'appearance' && data?.uiBranding && (
        <AppearanceSettingsTab
          initialConfig={data.uiBranding}
          onSaved={() => void queryClient.invalidateQueries({ queryKey: ['admin-settings'] })}
          onMessage={showMsg}
        />
      )}

      {tab === 'database' && data?.dbSnapshots && (
        <DatabaseSettingsTab
          initialConfig={data.dbSnapshots}
          schedulerInfo={systemQuery.data?.scheduler.dbSnapshots}
          onMessage={showMsg}
        />
      )}

      {tab === 'audit' && <AuditLogsTab rows={auditQuery.data ?? []} />}
    </div>
  );
}
