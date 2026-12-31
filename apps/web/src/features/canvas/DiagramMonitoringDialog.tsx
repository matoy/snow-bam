import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  DiagramMonitoringOverridesSchema,
  type DiagramMonitoringOverrides,
  type DiagramMonitoringPreviewRow,
  type DiagramMonitoringRules,
} from '@snow-bam/shared';
import { DiagramMonitoringFields } from '../../components/DiagramMonitoringFields';
import { HealthBadge } from '../../components/HealthBadge';
import { ModalDialog } from '../../components/ModalDialog';
import { apiFetch } from '../../lib/api';

interface Props {
  envId: string;
  rules: DiagramMonitoringRules;
  overrides: DiagramMonitoringOverrides;
  onStage: (value: DiagramMonitoringOverrides) => void;
  onClose: () => void;
}

export function DiagramMonitoringDialog({ envId, rules, overrides, onStage, onClose }: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(overrides);
  const parsed = DiagramMonitoringOverridesSchema.safeParse(draft);
  const preview = useMutation({
    mutationFn: (value: DiagramMonitoringOverrides) =>
      apiFetch<DiagramMonitoringPreviewRow[]>(
        `/api/v1/environments/${envId}/diagram/monitoring/preview`,
        {
          method: 'POST',
          body: JSON.stringify(value),
        },
      ),
  });

  return (
    <ModalDialog open title={t('monitoring.title')} onClose={onClose}>
      <div className="space-y-3">
        <DiagramMonitoringFields
          rules={rules}
          overrides={draft}
          onChange={(value) => {
            setDraft(value);
            preview.reset();
          }}
        />
        {!parsed.success && (
          <p role="alert" className="text-xs text-red-600">
            {t('monitoring.invalid')}
          </p>
        )}
        {preview.isError && (
          <p role="alert" className="text-xs text-red-600">
            {preview.error.message}
          </p>
        )}
        {preview.data && (
          <div className="max-h-48 overflow-y-auto" aria-live="polite">
            {preview.data.length === 0 ? (
              <p className="text-xs">{t('monitoring.noRows')}</p>
            ) : (
              <ul className="space-y-2">
                {preview.data.map(({ nodeKey, label, lbMatch, mode, target, status, poolName }) => (
                  <li
                    key={nodeKey}
                    className="space-y-1 rounded border border-[var(--border-color)] p-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="break-all">{label}</strong>
                      <HealthBadge status={status} compact />
                    </div>
                    <p className="break-words">
                      {lbMatch?.profile
                        ? t(`monitoring.${lbMatch.profile}`)
                        : t(`monitoring.mode.${mode}`)}
                      {target ? ` → ${target}` : ''}
                    </p>
                    {lbMatch?.issue && <p>{t(`monitoring.issue.${lbMatch.issue}`)}</p>}
                    <p>
                      {t('canvas.redundancyGroup')}: {poolName ?? t('canvas.noGroup')}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <p className="text-xs text-[var(--text-secondary)]">{t('monitoring.stageHint')}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-secondary text-xs" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn-secondary text-xs"
            disabled={!parsed.success || preview.isPending}
            onClick={() => {
              if (parsed.success) preview.mutate(parsed.data);
            }}
          >
            {preview.isPending ? t('common.loading') : t('monitoring.preview')}
          </button>
          <button
            type="button"
            className="btn-primary text-xs"
            disabled={!parsed.success}
            onClick={() => {
              if (parsed.success) onStage(parsed.data);
            }}
          >
            {t('monitoring.apply')}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
