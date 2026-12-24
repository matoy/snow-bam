import { useTranslation } from 'react-i18next';
import { formatDateTime } from '../../i18n/format';
import { NoAutofillInput } from './NoAutofillInput';
import type { AdminSystemResponse } from './types';

interface SchedulerCardProps {
  label: string;
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  intervalId: string;
  intervalName: string;
  intervalLabel: string;
  min: number;
  max: number;
  fallback: number;
  interval: number;
  onIntervalChange: (interval: number) => void;
  status: AdminSystemResponse['scheduler']['serviceNow' | 'centreon'] | undefined;
}

export function SchedulerCard({
  label,
  enabled,
  onEnabledChange,
  intervalId,
  intervalName,
  intervalLabel,
  min,
  max,
  fallback,
  interval,
  onIntervalChange,
  status,
}: SchedulerCardProps) {
  const { t } = useTranslation();
  const state = status?.running ? 'running' : (status?.lastStatus ?? 'idle');

  return (
    <div className="p-4 rounded-lg border border-[var(--border-color)] space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 font-semibold">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onEnabledChange(e.target.checked)}
          />
          {label}
        </label>
        <span className="px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[10px] font-semibold uppercase">
          {t(`runStatus.${state}`, state)}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <label htmlFor={intervalId} className="text-[var(--text-secondary)] flex-1">
          {intervalLabel}
        </label>
        <NoAutofillInput
          id={intervalId}
          name={intervalName}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={interval}
          onChange={(e) => onIntervalChange(Math.max(min, Number(e.target.value) || fallback))}
          className="input-field w-24 text-xs"
        />
      </div>
      <div className="text-[11px] text-[var(--text-secondary)] space-y-0.5">
        <div>
          {t('admin.lastRun')}: {formatDateTime(status?.lastRunAt)}
        </div>
        <div>
          {t('admin.nextRun')}: {formatDateTime(status?.nextRunAt)}
        </div>
        {status?.lastError && (
          <div className="text-amber-700 dark:text-amber-300">{status.lastError}</div>
        )}
      </div>
    </div>
  );
}
