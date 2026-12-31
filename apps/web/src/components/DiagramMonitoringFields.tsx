import type { DiagramMonitoringOverrides, DiagramMonitoringRules } from '@snow-bam/shared';
import { useTranslation } from 'react-i18next';

interface Props {
  rules: DiagramMonitoringRules;
  overrides?: DiagramMonitoringOverrides;
  onChange: (value: DiagramMonitoringOverrides) => void;
}

export function DiagramMonitoringFields({ rules, overrides, onChange }: Props) {
  const { t } = useTranslation();
  const effective = {
    network: overrides?.network ?? rules.network,
    cloud: overrides?.cloud ?? rules.cloud,
    allowLbPoolMembers: overrides?.allowLbPoolMembers ?? rules.allowLbPoolMembers,
  };
  const current = overrides ?? rules;
  const keys = ['network', 'cloud'] as const;
  const inherited = (key: keyof DiagramMonitoringRules) =>
    overrides !== undefined && overrides[key] === undefined;
  const change = <K extends keyof DiagramMonitoringRules>(
    key: K,
    value: DiagramMonitoringRules[K] | undefined,
  ) => onChange({ ...current, [key]: value });
  const inputClass = 'input-field w-full text-xs';

  return (
    <div className="space-y-3">
      {keys.map((profile) => {
        const rule = effective[profile];
        const update = (patch: Partial<DiagramMonitoringRules['cloud']>) => {
          if (profile === 'network') change('network', { ...effective.network, ...patch });
          else change('cloud', { ...effective.cloud, ...patch });
        };
        return (
          <fieldset
            key={profile}
            className="rounded border border-[var(--border-color)] px-3 pb-3 text-xs"
          >
            <legend className="px-1 font-semibold">{t(`monitoring.${profile}`)}</legend>
            <p className="mb-2 text-[var(--text-secondary)]">{t(`monitoring.${profile}Hint`)}</p>
            {overrides !== undefined && (
              <label className="mb-2 flex gap-2">
                <input
                  type="checkbox"
                  checked={inherited(profile)}
                  onChange={(event) => {
                    if (event.target.checked) change(profile, undefined);
                    else if (profile === 'network') change('network', effective.network);
                    else change('cloud', effective.cloud);
                  }}
                />
                {t('monitoring.inherit')}
              </label>
            )}
            <fieldset
              disabled={inherited(profile)}
              className="grid gap-2 disabled:opacity-60 sm:grid-cols-2"
            >
              <label className="flex gap-2 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={(event) => update({ enabled: event.target.checked })}
                />
                {t('monitoring.enabled')}
              </label>
              <label>
                {t('monitoring.ownerClass')}
                <input
                  className={inputClass}
                  maxLength={120}
                  value={rule.ownerClass}
                  onChange={(event) => update({ ownerClass: event.target.value })}
                />
              </label>
              <label>
                {t('monitoring.separator')}
                <input
                  className={inputClass}
                  maxLength={16}
                  value={rule.separator}
                  onChange={(event) => update({ separator: event.target.value })}
                />
              </label>
              {profile === 'network' && (
                <>
                  <label>
                    {t('monitoring.checkPrefix')}
                    <input
                      className={inputClass}
                      maxLength={120}
                      value={effective.network.checkPrefix}
                      onChange={(event) =>
                        change('network', { ...effective.network, checkPrefix: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    {t('monitoring.pathPrefix')}
                    <input
                      className={inputClass}
                      maxLength={250}
                      placeholder="/Common/"
                      value={effective.network.pathPrefix}
                      onChange={(event) =>
                        change('network', { ...effective.network, pathPrefix: event.target.value })
                      }
                    />
                  </label>
                </>
              )}
            </fieldset>
          </fieldset>
        );
      })}
      <fieldset className="rounded border border-[var(--border-color)] px-3 pb-3 text-xs">
        <legend className="px-1 font-semibold">{t('monitoring.poolMembers')}</legend>
        {overrides !== undefined && (
          <label className="mb-2 flex gap-2">
            <input
              type="checkbox"
              checked={inherited('allowLbPoolMembers')}
              onChange={(event) =>
                change(
                  'allowLbPoolMembers',
                  event.target.checked ? undefined : rules.allowLbPoolMembers,
                )
              }
            />
            {t('monitoring.inherit')}
          </label>
        )}
        <label className="flex gap-2">
          <input
            type="checkbox"
            disabled={inherited('allowLbPoolMembers')}
            checked={effective.allowLbPoolMembers}
            onChange={(event) => change('allowLbPoolMembers', event.target.checked)}
          />
          {t('monitoring.allowMembers')}
        </label>
      </fieldset>
    </div>
  );
}
