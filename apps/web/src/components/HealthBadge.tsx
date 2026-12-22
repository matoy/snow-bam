import { useTranslation } from 'react-i18next';
import type { HealthStatus } from '@snow-bam/shared';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  MinusCircle,
  ShieldCheck,
} from 'lucide-react';

interface HealthBadgeProps {
  status: HealthStatus;
  degraded?: boolean;
  inDowntime?: boolean;
  acknowledged?: boolean;
  compact?: boolean;
}

const STYLE_MAP: Record<HealthStatus, string> = {
  OK: 'text-[var(--status-ok)] bg-[var(--status-ok-bg)] border-[var(--status-ok)]/30',
  WARNING:
    'text-[var(--status-warning)] bg-[var(--status-warning-bg)] border-[var(--status-warning)]/30',
  CRITICAL:
    'text-[var(--status-critical)] bg-[var(--status-critical-bg)] border-[var(--status-critical)]/30',
  UNKNOWN:
    'text-[var(--status-unknown)] bg-[var(--status-unknown-bg)] border-[var(--status-unknown)]/30',
  UNMONITORED:
    'text-[var(--status-unmonitored)] bg-[var(--status-unmonitored-bg)] border-[var(--status-unmonitored)]/30',
};

export function HealthBadge({
  status,
  degraded = false,
  inDowntime = false,
  acknowledged = false,
  compact = false,
}: HealthBadgeProps) {
  const { t } = useTranslation();

  const Icon =
    status === 'OK'
      ? CheckCircle2
      : status === 'WARNING'
        ? AlertTriangle
        : status === 'CRITICAL'
          ? AlertOctagon
          : status === 'UNKNOWN'
            ? HelpCircle
            : MinusCircle;

  const label = degraded && status === 'WARNING' ? t('status.degraded') : t(`status.${status}`);

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span
        className={`inline-flex items-center gap-1 border rounded-full font-semibold ${compact ? 'text-[10px] px-1.5 py-0.5' : 'text-xs px-2.5 py-0.5'} ${STYLE_MAP[status]}`}
      >
        <Icon size={compact ? 11 : 13} aria-hidden="true" />
        <span>{label}</span>
      </span>
      {inDowntime && (
        <span
          className="inline-flex items-center gap-0.5 rounded-full border border-blue-500/30 bg-blue-500/15 text-blue-600 dark:text-blue-300 font-semibold text-[10px] px-1.5 py-0.5"
          title={t('status.downtime')}
        >
          <Clock size={10} aria-hidden="true" />
          {t('status.downtime')}
        </span>
      )}
      {acknowledged && (
        <span
          className="inline-flex items-center gap-0.5 rounded-full border border-purple-500/30 bg-purple-500/15 text-purple-600 dark:text-purple-300 font-semibold text-[10px] px-1.5 py-0.5"
          title={t('status.ack')}
        >
          <ShieldCheck size={10} aria-hidden="true" />
          {t('status.ack')}
        </span>
      )}
    </span>
  );
}
