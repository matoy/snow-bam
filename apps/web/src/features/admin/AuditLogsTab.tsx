import { useTranslation } from 'react-i18next';
import type { AuditLogRow } from './types';
import { formatDateTime } from '../../i18n/format';

interface AuditLogsTabProps {
  rows: AuditLogRow[];
}

export function AuditLogsTab({ rows }: AuditLogsTabProps) {
  const { t } = useTranslation();

  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={t('admin.tabAudit')}
      className="surface-card overflow-x-auto"
    >
      <table className="w-full text-xs text-left">
        <thead className="bg-[var(--bg-subtle)] uppercase text-[var(--text-secondary)]">
          <tr>
            <th className="px-4 py-2.5">{t('admin.auditColTimestamp')}</th>
            <th className="px-4 py-2.5">{t('admin.auditColActor')}</th>
            <th className="px-4 py-2.5">{t('admin.auditColAction')}</th>
            <th className="px-4 py-2.5">{t('admin.auditColTarget')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-color)]">
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="px-4 py-2 whitespace-nowrap">{formatDateTime(row.createdAt)}</td>
              <td className="px-4 py-2">{row.actorEmail ?? t('admin.auditSystemActor')}</td>
              <th scope="row" className="px-4 py-2 font-mono font-medium">
                {row.action}
              </th>
              <td className="px-4 py-2">
                {row.targetType} {row.targetId ? `(${row.targetId})` : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
