import { Trans, useTranslation } from 'react-i18next';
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
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="centreon-settings-tab-centreonBaseUrl"
          >
            {t('connector.centreonBaseUrl')}
          </label>
          <NoAutofillInput
            id="centreon-settings-tab-centreonBaseUrl"
            name="cfg_centreon_url"
            className="input-field w-full"
            value={centreon.baseUrl}
            onChange={(e) => onCentreonChange({ ...centreon, baseUrl: e.target.value })}
            placeholder="https://centreon.example.com"
          />
        </div>
        <div>
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="centreon-settings-tab-apiVersion"
          >
            {t('connector.apiVersion')}
          </label>
          <NoAutofillInput
            id="centreon-settings-tab-apiVersion"
            name="cfg_centreon_api_version"
            className="input-field w-full"
            value={centreon.apiVersion}
            onChange={(e) => onCentreonChange({ ...centreon, apiVersion: e.target.value })}
            placeholder={t('connector.apiVersionHint')}
          />
        </div>
        <div className="md:col-span-2 text-xs bg-[var(--bg-subtle)] px-3 py-2 rounded-lg text-[var(--text-secondary)]">
          <strong>{t('connector.effectiveApiBase')}</strong> <code>{effectiveBase}</code>
        </div>
        <div>
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="centreon-settings-tab-apiAuthMode"
          >
            {t('connector.apiAuthMode')}
          </label>
          <select
            id="centreon-settings-tab-apiAuthMode"
            className="input-field w-full"
            value={centreon.authMode}
            onChange={(e) =>
              onCentreonChange({
                ...centreon,
                authMode: e.target.value as CentreonConfig['authMode'],
              })
            }
          >
            <option value="api_token">{t('connector.apiToken')}</option>
            <option value="credentials">{t('connector.sessionToken')}</option>
          </select>
        </div>
        {centreon.authMode === 'api_token' ? (
          <div className="md:col-span-2">
            <label
              className="block text-xs font-medium mb-1"
              htmlFor="centreon-settings-tab-apiTokenWriteOnly"
            >
              {t('connector.apiTokenWriteOnly')}
            </label>
            <NoAutofillInput
              id="centreon-settings-tab-apiTokenWriteOnly"
              name="cfg_centreon_token"
              type="password"
              lockUntilFocus
              className="input-field w-full"
              value={centreonToken}
              onChange={(e) => onCentreonTokenChange(e.target.value)}
              placeholder={secrets?.apiToken.masked ?? t('connector.enterApiToken')}
            />
          </div>
        ) : (
          <>
            <div>
              <label
                className="block text-xs font-medium mb-1"
                htmlFor="centreon-settings-tab-username"
              >
                {t('connector.username')}
              </label>
              <NoAutofillInput
                id="centreon-settings-tab-username"
                name="cfg_centreon_account"
                lockUntilFocus
                className="input-field w-full"
                value={centreon.username}
                onChange={(e) => onCentreonChange({ ...centreon, username: e.target.value })}
              />
            </div>
            <div>
              <label
                className="block text-xs font-medium mb-1"
                htmlFor="centreon-settings-tab-passwordWriteOnly"
              >
                {t('connector.passwordWriteOnly')}
              </label>
              <NoAutofillInput
                id="centreon-settings-tab-passwordWriteOnly"
                name="cfg_centreon_secret"
                type="password"
                lockUntilFocus
                className="input-field w-full"
                value={centreonPass}
                onChange={(e) => onCentreonPassChange(e.target.value)}
                placeholder={secrets?.password.masked ?? t('connector.enterPassword')}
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
          {t('connector.verifyTls')}
        </label>
        <div className="md:col-span-2">
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="centreon-settings-tab-customCa"
          >
            {t('connector.customCa')}
          </label>
          <textarea
            id="centreon-settings-tab-customCa"
            rows={4}
            spellCheck={false}
            className="input-field w-full font-mono text-[11px]"
            value={centreon.customCaCertPem}
            onChange={(e) => onCentreonChange({ ...centreon, customCaCertPem: e.target.value })}
            placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----"
          />
          <p className="text-[11px] text-[var(--text-secondary)] mt-1">
            {t('connector.centreonCaHint')}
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
          {t('connector.suppressDowntime')}
        </label>
        <div className="md:col-span-2">
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="centreon-settings-tab-deepLinkTemplate"
          >
            {t('connector.deepLinkTemplate')}
          </label>
          <NoAutofillInput
            id="centreon-settings-tab-deepLinkTemplate"
            name="cfg_centreon_deep_link"
            className="input-field w-full font-mono text-[11px]"
            value={centreon.deepLinkTemplate}
            onChange={(e) => onCentreonChange({ ...centreon, deepLinkTemplate: e.target.value })}
            placeholder={t('connector.deepLinkPlaceholder')}
          />
          <p className="text-[11px] text-[var(--text-secondary)] mt-1">
            <Trans
              i18nKey="connector.deepLinkHint"
              components={{ code: <code /> }}
              values={{
                filter: 'h.name:<hostName>',
                placeholders: '{baseUrl}, {hostName}, {hostId}, {serviceId}, {serviceName}',
              }}
              shouldUnescape
              tOptions={{ interpolation: { escapeValue: true } }}
            />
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
              t('connector.centreonSaved'),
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
