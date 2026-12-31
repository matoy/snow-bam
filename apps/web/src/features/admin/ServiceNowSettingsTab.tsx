import { useTranslation } from 'react-i18next';
import type { ServiceNowConfig } from '@snow-bam/shared';
import { CmdbSchemaEditor } from '../../components/CmdbSchemaEditor';
import { NoAutofillInput } from './NoAutofillInput';
import type { AdminSettingsResponse } from './types';

interface ServiceNowSettingsTabProps {
  snow: ServiceNowConfig;
  onSnowChange: (config: ServiceNowConfig) => void;
  snowPass: string;
  onSnowPassChange: (val: string) => void;
  snowClientSecret: string;
  onSnowClientSecretChange: (val: string) => void;
  secrets: AdminSettingsResponse['serviceNow']['secrets'] | undefined;
  onSaveAndReload: (url: string, body: unknown, okText: string) => Promise<void>;
  onRunTest: (url: string) => Promise<void>;
}

export function ServiceNowSettingsTab({
  snow,
  onSnowChange,
  snowPass,
  onSnowPassChange,
  snowClientSecret,
  onSnowClientSecretChange,
  secrets,
  onSaveAndReload,
  onRunTest,
}: ServiceNowSettingsTabProps) {
  const { t } = useTranslation();

  return (
    <div className="surface-card p-6 space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="service-now-settings-tab-instanceUrl"
          >
            {t('connector.instanceUrl')}
          </label>
          <NoAutofillInput
            id="service-now-settings-tab-instanceUrl"
            name="cfg_snow_url"
            className="input-field w-full"
            value={snow.instanceUrl}
            onChange={(e) => onSnowChange({ ...snow, instanceUrl: e.target.value })}
            placeholder="https://instance.service-now.com"
          />
        </div>
        <div>
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="service-now-settings-tab-authMode"
          >
            {t('connector.authMode')}
          </label>
          <select
            id="service-now-settings-tab-authMode"
            className="input-field w-full"
            value={snow.authMode}
            onChange={(e) =>
              onSnowChange({ ...snow, authMode: e.target.value as ServiceNowConfig['authMode'] })
            }
          >
            <option value="basic">{t('connector.basicAuth')}</option>
            <option value="oauth2_client_credentials">{t('connector.oauthClient')}</option>
          </select>
        </div>
        <div>
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="service-now-settings-tab-itDomainField"
          >
            {t('connector.itDomainField')}
          </label>
          <NoAutofillInput
            id="service-now-settings-tab-itDomainField"
            name="cfg_snow_it_domain_field"
            className="input-field w-full"
            value={snow.fields.itDomain}
            onChange={(e) =>
              onSnowChange({ ...snow, fields: { ...snow.fields, itDomain: e.target.value } })
            }
          />
        </div>
        <div>
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="service-now-settings-tab-criticalityField"
          >
            {t('connector.criticalityField')}
          </label>
          <NoAutofillInput
            id="service-now-settings-tab-criticalityField"
            name="cfg_snow_criticality_field"
            className="input-field w-full"
            value={snow.fields.businessCriticality}
            onChange={(e) =>
              onSnowChange({
                ...snow,
                fields: { ...snow.fields, businessCriticality: e.target.value },
              })
            }
          />
        </div>
        {snow.authMode === 'basic' ? (
          <>
            <div>
              <label
                className="block text-xs font-medium mb-1"
                htmlFor="service-now-settings-tab-username"
              >
                {t('connector.username')}
              </label>
              <NoAutofillInput
                id="service-now-settings-tab-username"
                name="cfg_snow_account"
                lockUntilFocus
                className="input-field w-full"
                value={snow.username}
                onChange={(e) => onSnowChange({ ...snow, username: e.target.value })}
              />
            </div>
            <div>
              <label
                className="block text-xs font-medium mb-1"
                htmlFor="service-now-settings-tab-passwordWriteOnly"
              >
                {t('connector.passwordWriteOnly')}
              </label>
              <NoAutofillInput
                id="service-now-settings-tab-passwordWriteOnly"
                name="cfg_snow_secret"
                type="password"
                lockUntilFocus
                className="input-field w-full"
                value={snowPass}
                onChange={(e) => onSnowPassChange(e.target.value)}
                placeholder={secrets?.password.masked ?? t('connector.enterPassword')}
              />
            </div>
          </>
        ) : (
          <>
            <div>
              <label
                className="block text-xs font-medium mb-1"
                htmlFor="service-now-settings-tab-clientId"
              >
                {t('connector.clientId')}
              </label>
              <NoAutofillInput
                id="service-now-settings-tab-clientId"
                name="cfg_snow_client_id"
                lockUntilFocus
                className="input-field w-full"
                value={snow.clientId}
                onChange={(e) => onSnowChange({ ...snow, clientId: e.target.value })}
              />
            </div>
            <div>
              <label
                className="block text-xs font-medium mb-1"
                htmlFor="service-now-settings-tab-clientSecretWriteOnly"
              >
                {t('connector.clientSecretWriteOnly')}
              </label>
              <NoAutofillInput
                id="service-now-settings-tab-clientSecretWriteOnly"
                name="cfg_snow_client_secret"
                type="password"
                lockUntilFocus
                className="input-field w-full"
                value={snowClientSecret}
                onChange={(e) => onSnowClientSecretChange(e.target.value)}
                placeholder={secrets?.clientSecret.masked ?? t('connector.enterClientSecret')}
              />
            </div>
          </>
        )}
        <label className="flex items-center gap-2 text-xs md:col-span-2">
          <input
            type="checkbox"
            checked={snow.verifyTls}
            onChange={(e) => onSnowChange({ ...snow, verifyTls: e.target.checked })}
          />
          {t('connector.verifyTls')}
        </label>
        <div className="md:col-span-2 flex flex-wrap items-center gap-4 pt-2 border-t border-[var(--border-color)] text-xs">
          <label className="flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              checked={snow.autoSyncEnabled}
              onChange={(e) => onSnowChange({ ...snow, autoSyncEnabled: e.target.checked })}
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
                onSnowChange({
                  ...snow,
                  catalogSyncIntervalMinutes: Math.max(5, Number(e.target.value) || 240),
                })
              }
              className="input-field w-24 text-xs"
            />
          </label>
        </div>
        <div className="md:col-span-2">
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="service-now-settings-tab-customCa"
          >
            {t('connector.customCa')}
          </label>
          <textarea
            id="service-now-settings-tab-customCa"
            rows={4}
            spellCheck={false}
            className="input-field w-full font-mono text-[11px]"
            value={snow.customCaCertPem}
            onChange={(e) => onSnowChange({ ...snow, customCaCertPem: e.target.value })}
            placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----"
          />
          <p className="text-[11px] text-[var(--text-secondary)] mt-1">
            {t('connector.snowCaHint')}
          </p>
        </div>
        <CmdbSchemaEditor snow={snow} onChange={onSnowChange} />
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() =>
            void onSaveAndReload(
              '/api/v1/admin/settings/servicenow',
              { config: snow, secrets: { password: snowPass, clientSecret: snowClientSecret } },
              t('connector.snowSaved'),
            ).then(() => {
              onSnowPassChange('');
              onSnowClientSecretChange('');
            })
          }
          className="btn-primary text-sm cursor-pointer"
        >
          {t('common.save')}
        </button>
        <button
          type="button"
          onClick={() => void onRunTest('/api/v1/admin/test/servicenow')}
          className="btn-secondary text-sm cursor-pointer"
        >
          {t('common.test')}
        </button>
      </div>
    </div>
  );
}
