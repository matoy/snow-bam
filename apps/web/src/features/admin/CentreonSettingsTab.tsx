import { useTranslation } from 'react-i18next';
import { DiagramMonitoringRulesSchema, type CentreonConfig } from '@snow-bam/shared';
import { DiagramMonitoringFields } from '../../components/DiagramMonitoringFields';
import { NoAutofillInput } from './NoAutofillInput';
import type { AdminSettingsResponse } from './types';

interface CentreonSettingsTabProps {
  centreon: CentreonConfig;
  onCentreonChange: (config: CentreonConfig) => void;
  centreonPass: string;
  onCentreonPassChange: (val: string) => void;
  centreonToken: string;
  onCentreonTokenChange: (val: string) => void;
  secrets: AdminSettingsResponse['centreon']['secrets'] | undefined;
  onSaveAndReload: (url: string, body: unknown, okText: string) => Promise<void>;
  onRunTest: (url: string) => Promise<void>;
}

export function CentreonSettingsTab({
  centreon,
  onCentreonChange,
  centreonPass,
  onCentreonPassChange,
  centreonToken,
  onCentreonTokenChange,
  secrets,
  onSaveAndReload,
  onRunTest,
}: CentreonSettingsTabProps) {
  const { t } = useTranslation();

  const effectiveBase = (() => {
    const base = (centreon.baseUrl || 'https://centreon.example.com').replace(/\/+$/, '');
    const ver = (centreon.apiVersion || 'latest').trim().replace(/^\/+|\/+$/g, '');
    const path = ver.startsWith('api/') ? `/${ver}` : `/api/${ver || 'latest'}`;
    return base.endsWith('/centreon') ? `${base}${path}` : `${base}/centreon${path}`;
  })();

  return (
    <div className="surface-card p-6 space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium mb-1">Centreon Base URL</label>
          <NoAutofillInput
            name="cfg_centreon_url"
            className="input-field w-full"
            value={centreon.baseUrl}
            onChange={(e) => onCentreonChange({ ...centreon, baseUrl: e.target.value })}
            placeholder="https://centreon.example.com"
          />
        </div>
        <div>
          <label className="block text-xs font-medium mb-1">API Version</label>
          <NoAutofillInput
            name="cfg_centreon_api_version"
            className="input-field w-full"
            value={centreon.apiVersion}
            onChange={(e) => onCentreonChange({ ...centreon, apiVersion: e.target.value })}
            placeholder="latest or v26.10"
          />
        </div>
        <div className="md:col-span-2 text-xs bg-[var(--bg-subtle)] px-3 py-2 rounded-lg text-[var(--text-secondary)]">
          <strong>Effective API base:</strong> <code>{effectiveBase}</code>
        </div>
        <div>
          <label className="block text-xs font-medium mb-1">API v2 Auth Mode</label>
          <select
            className="input-field w-full"
            value={centreon.authMode}
            onChange={(e) =>
              onCentreonChange({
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
              onChange={(e) => onCentreonTokenChange(e.target.value)}
              placeholder={secrets?.apiToken.masked ?? 'Enter API token'}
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
                onChange={(e) => onCentreonChange({ ...centreon, username: e.target.value })}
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
                onChange={(e) => onCentreonPassChange(e.target.value)}
                placeholder={secrets?.password.masked ?? 'Enter password'}
              />
            </div>
          </>
        )}
        <label className="flex items-center gap-2 text-xs md:col-span-2">
          <input
            type="checkbox"
            checked={centreon.verifyTls}
            onChange={(e) => onCentreonChange({ ...centreon, verifyTls: e.target.checked })}
          />
          Verify TLS certificate (recommended — uncheck only if using a self-signed endpoint without
          a CA cert)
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
            onChange={(e) => onCentreonChange({ ...centreon, customCaCertPem: e.target.value })}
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
              onCentreonChange({ ...centreon, downtimeSuppressesCritical: e.target.checked })
            }
          />
          Suppress CRITICAL status escalation for components currently in Centreon downtime
        </label>
        <div className="md:col-span-2">
          <label className="block text-xs font-medium mb-1">Deep Link Template (optional)</label>
          <NoAutofillInput
            name="cfg_centreon_deep_link"
            className="input-field w-full font-mono text-[11px]"
            value={centreon.deepLinkTemplate}
            onChange={(e) => onCentreonChange({ ...centreon, deepLinkTemplate: e.target.value })}
            placeholder="Leave blank for built-in Centreon 26.10 Resources Status link"
          />
          <p className="text-[11px] text-[var(--text-secondary)] mt-1">
            When blank, Snow-BAM builds a native Centreon 26.10 Resources Status link filtering{' '}
            <code>h.name:&lt;hostName&gt;</code> and opening the host Services/Alerts drawer
            (bypassing browser-cached filters). Placeholders: <code>{'{baseUrl}'}</code>,{' '}
            <code>{'{hostName}'}</code>, <code>{'{hostId}'}</code>, <code>{'{serviceId}'}</code>,{' '}
            <code>{'{serviceName}'}</code>.
          </p>
        </div>
        <div className="md:col-span-2 flex flex-wrap items-center gap-4 pt-2 border-t border-[var(--border-color)] text-xs">
          <label className="flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              checked={centreon.autoSyncEnabled}
              onChange={(e) => onCentreonChange({ ...centreon, autoSyncEnabled: e.target.checked })}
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
                onCentreonChange({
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
                onCentreonChange({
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
      <h3 className="text-sm font-semibold">{t('monitoring.title')}</h3>
      <DiagramMonitoringFields
        rules={centreon.diagramMonitoring}
        onChange={(patch) =>
          onCentreonChange({
            ...centreon,
            diagramMonitoring: { ...centreon.diagramMonitoring, ...patch },
          })
        }
      />
      {!DiagramMonitoringRulesSchema.safeParse(centreon.diagramMonitoring).success && (
        <p role="alert" className="text-xs text-red-600">
          {t('monitoring.invalid')}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!DiagramMonitoringRulesSchema.safeParse(centreon.diagramMonitoring).success}
          onClick={() =>
            void onSaveAndReload(
              '/api/v1/admin/settings/centreon',
              {
                config: centreon,
                secrets: { password: centreonPass, apiToken: centreonToken },
              },
              'Centreon settings saved',
            ).then(() => {
              onCentreonPassChange('');
              onCentreonTokenChange('');
            })
          }
          className="btn-primary text-sm cursor-pointer"
        >
          {t('common.save')}
        </button>
        <button
          type="button"
          onClick={() => void onRunTest('/api/v1/admin/test/centreon')}
          className="btn-secondary text-sm cursor-pointer"
        >
          {t('common.test')}
        </button>
      </div>
    </div>
  );
}
