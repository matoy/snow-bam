import { useTranslation } from 'react-i18next';
import type { HealthStatus } from '@snow-bam/shared';

interface DomainsSummaryTilesProps {
  primaryLabel: string;
  primaryCount: number;
  secondaryLabel: string;
  secondaryCount: number;
  okCount: number;
  warnCount: number;
  critCount: number;
  selectedStatuses: HealthStatus[];
  onClearStatuses: () => void;
  onToggleStatus: (status: HealthStatus) => void;
}

export function DomainsSummaryTiles(props: DomainsSummaryTilesProps) {
  const { t } = useTranslation();
  const statusTileClass = (status: HealthStatus, ringClass: string, bgClass: string) => {
    const isActive = props.selectedStatuses.includes(status);
    const dimmed = props.selectedStatuses.length > 0 && !isActive;
    return `surface-card px-4 py-3 text-left transition cursor-pointer hover:bg-[var(--bg-subtle)] ${
      isActive ? `ring-2 ${ringClass} ${bgClass}` : ''
    } ${dimmed ? 'opacity-60 hover:opacity-100' : ''}`;
  };

  return (
    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
      <button
        type="button"
        aria-pressed={props.selectedStatuses.length === 0}
        title={props.selectedStatuses.length > 0 ? t('domains.clearStatusFilter') : undefined}
        onClick={props.onClearStatuses}
        className={`surface-card px-4 py-3 text-left transition cursor-pointer hover:bg-[var(--bg-subtle)] ${
          props.selectedStatuses.length > 0 ? 'ring-1 ring-[var(--border-color)]' : ''
        }`}
      >
        <div className="text-[11px] uppercase text-[var(--text-secondary)] flex items-center justify-between gap-1">
          <span>{props.primaryLabel}</span>
          {props.selectedStatuses.length > 0 && (
            <span className="text-[10px] font-medium text-[var(--accent)] normal-case">
              {t('domains.clearStatusFilter')}
            </span>
          )}
        </div>
        <div className="text-xl font-bold">{props.primaryCount}</div>
      </button>
      <div className="surface-card px-4 py-3">
        <div className="text-[11px] uppercase text-[var(--text-secondary)]">
          {props.secondaryLabel}
        </div>
        <div className="text-xl font-bold">{props.secondaryCount}</div>
      </div>
      <button
        type="button"
        aria-pressed={props.selectedStatuses.includes('OK')}
        title={t('domains.clickToFilterStatus')}
        onClick={() => props.onToggleStatus('OK')}
        className={statusTileClass('OK', 'ring-[var(--status-ok)]', 'bg-[var(--status-ok-bg)]')}
      >
        <div className="text-[11px] uppercase text-[var(--text-secondary)]">{t('status.OK')}</div>
        <div className="text-xl font-bold text-[var(--status-ok)]">{props.okCount}</div>
      </button>
      <button
        type="button"
        aria-pressed={props.selectedStatuses.includes('WARNING')}
        title={t('domains.clickToFilterStatus')}
        onClick={() => props.onToggleStatus('WARNING')}
        className={statusTileClass(
          'WARNING',
          'ring-[var(--status-warning)]',
          'bg-[var(--status-warning-bg)]',
        )}
      >
        <div className="text-[11px] uppercase text-[var(--text-secondary)]">
          {t('status.WARNING')}
        </div>
        <div className="text-xl font-bold text-[var(--status-warning)]">{props.warnCount}</div>
      </button>
      <button
        type="button"
        aria-pressed={props.selectedStatuses.includes('CRITICAL')}
        title={t('domains.clickToFilterStatus')}
        onClick={() => props.onToggleStatus('CRITICAL')}
        className={statusTileClass(
          'CRITICAL',
          'ring-[var(--status-critical)]',
          'bg-[var(--status-critical-bg)]',
        )}
      >
        <div className="text-[11px] uppercase text-[var(--text-secondary)]">
          {t('status.CRITICAL')}
        </div>
        <div className="text-xl font-bold text-[var(--status-critical)]">{props.critCount}</div>
      </button>
    </div>
  );
}
