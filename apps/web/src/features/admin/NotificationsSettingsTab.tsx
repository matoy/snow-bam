import { useTranslation } from 'react-i18next';
import type { ChangePolicyConfig, NotificationConfig, OwnerLookupLevel } from '@snow-bam/shared';
import { NoAutofillInput } from './NoAutofillInput';
import type { AdminSettingsResponse } from './types';

interface NotificationsSettingsTabProps {
  policy: ChangePolicyConfig;
  onPolicyChange: (config: ChangePolicyConfig) => void;
  notif: NotificationConfig;
  onNotifChange: (config: NotificationConfig) => void;
  extraEmailsText: string;
  onExtraEmailsTextChange: (val: string) => void;
  smtpPass: string;
  onSmtpPassChange: (val: string) => void;
  graphSecret: string;
  onGraphSecretChange: (val: string) => void;
  webhookToken: string;
  onWebhookTokenChange: (val: string) => void;
  secrets: AdminSettingsResponse['notifications']['secrets'] | undefined;
  onSaveAndReload: (url: string, body: unknown, okText: string) => Promise<void>;
  onRunTest: (url: string) => Promise<void>;
}

export function NotificationsSettingsTab({
  policy,
  onPolicyChange,
  notif,
  onNotifChange,
  extraEmailsText,
  onExtraEmailsTextChange,
  smtpPass,
  onSmtpPassChange,
  graphSecret,
  onGraphSecretChange,
  webhookToken,
  onWebhookTokenChange,
  secrets,
  onSaveAndReload,
  onRunTest,
}: NotificationsSettingsTabProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-6">
      <div className="surface-card p-6 space-y-4">
        <h2 className="font-semibold text-base">{t('notif.changePolicy')}</h2>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={policy.requireApprovedChg}
            onChange={(e) => onPolicyChange({ ...policy, requireApprovedChg: e.target.checked })}
          />
          {t('admin.requireApprovedChg')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={policy.alwaysRequireSafeguard}
            onChange={(e) =>
              onPolicyChange({ ...policy, alwaysRequireSafeguard: e.target.checked })
            }
          />
          {t('admin.alwaysRequireSafeguard')}
        </label>
        <button
          type="button"
          onClick={() =>
            void onSaveAndReload(
              '/api/v1/admin/settings/change-policy',
              policy,
              t('notif.policySaved'),
            )
          }
          className="btn-primary text-xs cursor-pointer"
        >
          {t('common.save')} {t('notif.policy')}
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
            onChange={(e) => onNotifChange({ ...notif, enabled: e.target.checked })}
          />
          {t('admin.masterNotify')}
        </label>

        <div className="space-y-4">
          <div>
            <label
              className="block text-xs font-medium mb-1"
              htmlFor="notifications-settings-tab-ownerLevel"
            >
              {t('admin.ownerLevel')}
            </label>
            <select
              id="notifications-settings-tab-ownerLevel"
              className="input-field w-full md:max-w-md"
              value={notif.ownerLookupLevel}
              onChange={(e) =>
                onNotifChange({ ...notif, ownerLookupLevel: e.target.value as OwnerLookupLevel })
              }
            >
              <option value="business_app">{t('notif.levelApp')}</option>
              <option value="business_service">{t('notif.levelService')}</option>
              <option value="business_service_then_app">{t('notif.levelServiceThenApp')}</option>
              <option value="business_app_then_service">{t('notif.levelAppThenService')}</option>
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label
                className="flex items-center justify-between text-xs font-medium mb-1 gap-2"
                htmlFor="notifications-settings-tab-ownerFieldBusinessApp"
              >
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
                id="notifications-settings-tab-ownerFieldBusinessApp"
                name="cfg_notif_owner_field_ba"
                className="input-field w-full"
                value={notif.ownerSnowFieldBusinessApp}
                onChange={(e) =>
                  onNotifChange({ ...notif, ownerSnowFieldBusinessApp: e.target.value })
                }
                placeholder="it_application_owner"
              />
            </div>
            <div>
              <label
                className="flex items-center justify-between text-xs font-medium mb-1 gap-2"
                htmlFor="notifications-settings-tab-ownerFieldBusinessService"
              >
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
                id="notifications-settings-tab-ownerFieldBusinessService"
                name="cfg_notif_owner_field_bs"
                className="input-field w-full"
                value={notif.ownerSnowFieldBusinessService}
                onChange={(e) =>
                  onNotifChange({ ...notif, ownerSnowFieldBusinessService: e.target.value })
                }
                placeholder="owned_by"
              />
            </div>
          </div>
          <p className="text-[11px] text-[var(--text-secondary)]">{t('admin.ownerFieldHint')}</p>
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
                onChange={(e) => onNotifChange({ ...notif, notifySnowItOwner: e.target.checked })}
              />
              {t('admin.notifyOwner')}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={notif.notifyTeamManagers}
                onChange={(e) => onNotifChange({ ...notif, notifyTeamManagers: e.target.checked })}
              />
              {t('admin.notifyTeamManagers')}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={notif.notifyDomainManagers}
                onChange={(e) =>
                  onNotifChange({ ...notif, notifyDomainManagers: e.target.checked })
                }
              />
              {t('admin.notifyDomainManagers')}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={notif.notifyTeamEditors}
                onChange={(e) => onNotifChange({ ...notif, notifyTeamEditors: e.target.checked })}
              />
              {t('admin.notifyTeamEditors')}
            </label>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input
                type="checkbox"
                checked={notif.notifyBusinessServiceStakeholders}
                onChange={(e) =>
                  onNotifChange({ ...notif, notifyBusinessServiceStakeholders: e.target.checked })
                }
              />
              {t('admin.notifyStakeholders')}
            </label>
          </div>
          <div className="max-w-sm">
            <label
              className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
              htmlFor="notifications-settings-tab-stakeholdersField"
            >
              {t('admin.stakeholdersField')}
            </label>
            <NoAutofillInput
              id="notifications-settings-tab-stakeholdersField"
              name="cfg_notif_stakeholders_field"
              className="input-field w-full text-xs"
              value={notif.stakeholdersSnowField}
              onChange={(e) => onNotifChange({ ...notif, stakeholdersSnowField: e.target.value })}
              placeholder="stakeholders"
            />
          </div>
          <NoAutofillInput
            name="cfg_notif_extra_recipients"
            aria-label={t('notif.extraRecipients')}
            className="input-field w-full text-xs mt-2"
            value={extraEmailsText}
            onChange={(e) => onExtraEmailsTextChange(e.target.value)}
            placeholder={t('notif.extraRecipients')}
          />
        </div>

        <div className="space-y-3 border-t border-[var(--border-color)] pt-3 text-xs">
          <label className="flex items-center gap-2 font-semibold">
            <input
              type="checkbox"
              checked={notif.inAppEnabled}
              onChange={(e) => onNotifChange({ ...notif, inAppEnabled: e.target.checked })}
            />
            {t('notif.inApp')}
          </label>

          <div className="p-3 rounded-lg border border-[var(--border-color)] space-y-2">
            <label className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={notif.smtp.enabled}
                onChange={(e) =>
                  onNotifChange({ ...notif, smtp: { ...notif.smtp, enabled: e.target.checked } })
                }
              />
              {t('notif.smtp')}
            </label>
            {notif.smtp.enabled && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <NoAutofillInput
                  name="cfg_smtp_host"
                  aria-label={t('notif.smtpHost')}
                  lockUntilFocus
                  className="input-field"
                  placeholder={t('notif.smtpHost')}
                  value={notif.smtp.host}
                  onChange={(e) =>
                    onNotifChange({ ...notif, smtp: { ...notif.smtp, host: e.target.value } })
                  }
                />
                <NoAutofillInput
                  name="cfg_smtp_port"
                  aria-label={t('notif.port')}
                  type="number"
                  className="input-field"
                  placeholder={t('notif.port')}
                  value={notif.smtp.port}
                  onChange={(e) =>
                    onNotifChange({
                      ...notif,
                      smtp: { ...notif.smtp, port: Number(e.target.value) || 587 },
                    })
                  }
                />
                <NoAutofillInput
                  name="cfg_smtp_secret"
                  aria-label={t('notif.smtpPassword')}
                  type="password"
                  lockUntilFocus
                  className="input-field"
                  placeholder={secrets?.smtpPassword.masked ?? t('notif.smtpPassword')}
                  value={smtpPass}
                  onChange={(e) => onSmtpPassChange(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="p-3 rounded-lg border border-[var(--border-color)] space-y-2">
            <label className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={notif.graphApiM365.enabled}
                onChange={(e) =>
                  onNotifChange({
                    ...notif,
                    graphApiM365: { ...notif.graphApiM365, enabled: e.target.checked },
                  })
                }
              />
              {t('notif.graph')}
            </label>
            {notif.graphApiM365.enabled && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <NoAutofillInput
                  name="cfg_graph_tenant"
                  aria-label={t('notif.tenantId')}
                  lockUntilFocus
                  className="input-field"
                  placeholder={t('notif.tenantId')}
                  value={notif.graphApiM365.tenantId}
                  onChange={(e) =>
                    onNotifChange({
                      ...notif,
                      graphApiM365: { ...notif.graphApiM365, tenantId: e.target.value },
                    })
                  }
                />
                <NoAutofillInput
                  name="cfg_graph_client"
                  aria-label={t('connector.clientId')}
                  lockUntilFocus
                  className="input-field"
                  placeholder={t('connector.clientId')}
                  value={notif.graphApiM365.clientId}
                  onChange={(e) =>
                    onNotifChange({
                      ...notif,
                      graphApiM365: { ...notif.graphApiM365, clientId: e.target.value },
                    })
                  }
                />
                <NoAutofillInput
                  name="cfg_graph_sender"
                  aria-label={t('notif.senderUpn')}
                  lockUntilFocus
                  className="input-field"
                  placeholder={t('notif.senderUpn')}
                  value={notif.graphApiM365.senderUpn}
                  onChange={(e) =>
                    onNotifChange({
                      ...notif,
                      graphApiM365: { ...notif.graphApiM365, senderUpn: e.target.value },
                    })
                  }
                />
                <NoAutofillInput
                  name="cfg_graph_secret"
                  aria-label={t('connector.clientSecret')}
                  type="password"
                  lockUntilFocus
                  className="input-field"
                  placeholder={secrets?.graphClientSecret.masked ?? t('connector.clientSecret')}
                  value={graphSecret}
                  onChange={(e) => onGraphSecretChange(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="p-3 rounded-lg border border-[var(--border-color)] space-y-2">
            <label className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={notif.webhook.enabled}
                onChange={(e) =>
                  onNotifChange({
                    ...notif,
                    webhook: { ...notif.webhook, enabled: e.target.checked },
                  })
                }
              />
              {t('notif.webhook')}
            </label>
            {notif.webhook.enabled && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <NoAutofillInput
                  name="cfg_webhook_url"
                  aria-label={t('notif.webhook')}
                  className="input-field md:col-span-2"
                  placeholder="https://webhook.example.com/hook"
                  value={notif.webhook.url}
                  onChange={(e) =>
                    onNotifChange({ ...notif, webhook: { ...notif.webhook, url: e.target.value } })
                  }
                />
                <select
                  className="input-field"
                  aria-label={t('admin.webhookFormat')}
                  value={notif.webhook.format}
                  onChange={(e) =>
                    onNotifChange({
                      ...notif,
                      webhook: {
                        ...notif.webhook,
                        format: e.target.value as 'generic' | 'teams' | 'slack',
                      },
                    })
                  }
                >
                  <option value="generic">{t('notif.genericJson')}</option>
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
              void onSaveAndReload(
                '/api/v1/admin/settings/notifications',
                {
                  config: { ...notif, extraStaticRecipients: extras },
                  secrets: {
                    smtpPassword: smtpPass,
                    graphClientSecret: graphSecret,
                    webhookToken,
                  },
                },
                t('notif.saved'),
              ).then(() => {
                onSmtpPassChange('');
                onGraphSecretChange('');
                onWebhookTokenChange('');
              });
            }}
            className="btn-primary text-sm cursor-pointer"
          >
            {t('common.save')}
          </button>
          <button
            type="button"
            onClick={() => void onRunTest('/api/v1/admin/test/notification')}
            className="btn-secondary text-sm cursor-pointer"
          >
            {t('notif.sendTest')}
          </button>
        </div>
      </form>
    </div>
  );
}
