import { useTranslation } from 'react-i18next';
import type { DowntimeHistoryItem } from './types';
import { formatDateTime } from '../../i18n/format';

interface DowntimeHistoryTableProps {
  items: DowntimeHistoryItem[];
}

export function DowntimeHistoryTable({ items }: DowntimeHistoryTableProps) {
  const { t } = useTranslation();

  return (
    <section className="surface-card p-5 space-y-3">
      <h2 className="text-base font-semibold">{t('downtime.historyTitle')}</h2>
      <div
        tabIndex={0}
        role="region"
        aria-label={t('downtime.historyTitle')}
        className="overflow-x-auto border border-[var(--border-color)] rounded-lg"
      >
        <table className="w-full text-xs text-left">
          <thead className="bg-[var(--bg-subtle)] uppercase text-[var(--text-secondary)]">
            <tr>
              <th className="px-3 py-2">{t('downtime.historyColEnv')}</th>
              <th className="px-3 py-2">{t('downtime.historyColChgMode')}</th>
              <th className="px-3 py-2">{t('downtime.historyColActor')}</th>
              <th className="px-3 py-2">{t('downtime.historyColSafeguard')}</th>
              <th className="px-3 py-2">{t('downtime.historyColNotifications')}</th>
              <th className="px-3 py-2">{t('downtime.historyColWhen')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-color)]">
            {items.map((h) => (
              <tr key={h.id}>
                <th className="px-3 py-2 font-medium">{h.environmentName}</th>
                <td className="px-3 py-2">{h.chgNumber ?? t(`downtime.mode.${h.mode}`, h.mode)}</td>
                <td className="px-3 py-2">{h.actorEmail}</td>
                <td className="px-3 py-2">
                  {h.safeguardConfirmed ? t('downtime.safeguardConfirmedStatus') : t('common.na')}
                </td>
                <td className="px-3 py-2">
                  {t(`runStatus.${h.notificationStatus}`, h.notificationStatus)}
                </td>
                <td className="px-3 py-2">{formatDateTime(h.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
