import { useTranslation } from 'react-i18next';
import type { OidcConfig } from '@snow-bam/shared';
import { NoAutofillInput } from './NoAutofillInput';
import type { AdminSettingsResponse } from './types';

interface OidcSettingsTabProps {
  oidc: OidcConfig;
  onOidcChange: (config: OidcConfig) => void;
  oidcSecret: string;
  onOidcSecretChange: (val: string) => void;
  oidcMeta: AdminSettingsResponse['oidc'] | undefined;
  onSaveAndReload: (url: string, body: unknown, okText: string) => Promise<void>;
  onRunTest: (url: string) => Promise<void>;
}

export function OidcSettingsTab({
  oidc,
  onOidcChange,
  oidcSecret,
  onOidcSecretChange,
  oidcMeta,
  onSaveAndReload,
  onRunTest,
}: OidcSettingsTabProps) {
  const { t } = useTranslation();

  return (
    <form
      autoComplete="off"
      onSubmit={(e) => e.preventDefault()}
      className="surface-card p-6 space-y-4"
    >
      <div className="text-xs bg-[var(--bg-subtle)] p-3 rounded-lg">
        <strong>{t('oidc.redirectUri')}</strong> <code>{oidcMeta?.redirectUri}</code>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label className="flex items-center gap-2 text-sm md:col-span-2">
          <input
            type="checkbox"
            checked={oidc.enabled}
            onChange={(e) => onOidcChange({ ...oidc, enabled: e.target.checked })}
          />
          {t('oidc.enable')}
        </label>
        <div>
          <label className="block text-xs font-medium mb-1" htmlFor="oidc-settings-tab-tenantId">
            {t('oidc.tenantId')}
          </label>
          <NoAutofillInput
            id="oidc-settings-tab-tenantId"
            name="cfg_oidc_tenant"
            lockUntilFocus
            className="input-field w-full"
            value={oidc.tenantId}
            onChange={(e) => onOidcChange({ ...oidc, tenantId: e.target.value })}
          />
        </div>
        <div>
          <label className="block text-xs font-medium mb-1" htmlFor="oidc-settings-tab-clientId">
            {t('connector.clientId')}
          </label>
          <NoAutofillInput
            id="oidc-settings-tab-clientId"
            name="cfg_oidc_client"
            lockUntilFocus
            className="input-field w-full"
            value={oidc.clientId}
            onChange={(e) => onOidcChange({ ...oidc, clientId: e.target.value })}
          />
        </div>
        <div className="md:col-span-2">
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="oidc-settings-tab-clientSecretWriteOnly"
          >
            {t('connector.clientSecretWriteOnly')}
          </label>
          <NoAutofillInput
            id="oidc-settings-tab-clientSecretWriteOnly"
            name="cfg_oidc_secret"
            type="password"
            lockUntilFocus
            className="input-field w-full"
            value={oidcSecret}
            onChange={(e) => onOidcSecretChange(e.target.value)}
            placeholder={oidcMeta?.secrets.clientSecret.masked ?? t('connector.enterClientSecret')}
          />
        </div>
        <label className="flex items-center gap-2 text-xs md:col-span-2">
          <input
            type="checkbox"
            checked={oidc.breakGlassLocalEnabled}
            onChange={(e) => onOidcChange({ ...oidc, breakGlassLocalEnabled: e.target.checked })}
          />
          {t('oidc.keepLocalAdmin')}
        </label>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() =>
            void onSaveAndReload(
              '/api/v1/admin/settings/oidc',
              { config: oidc, secrets: { clientSecret: oidcSecret } },
              t('oidc.saved'),
            ).then(() => onOidcSecretChange(''))
          }
          className="btn-primary text-sm cursor-pointer"
        >
          {t('common.save')}
        </button>
        <button
          type="button"
          onClick={() => void onRunTest('/api/v1/admin/test/oidc')}
          className="btn-secondary text-sm cursor-pointer"
        >
          {t('oidc.testDiscovery')}
        </button>
      </div>
    </form>
  );
}
