import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { formatDateTime } from '../../i18n/format';
import type { BackupPreviewData } from './types';

export function BackupPreviewPanel({
  loading,
  error,
  preview,
}: {
  loading: boolean;
  error: string | null;
  preview: BackupPreviewData | null;
}) {
  const { t } = useTranslation();

  if (loading) {
    return (
      <div className="p-3 rounded-lg bg-[var(--bg-subtle)] text-xs text-[var(--text-secondary)]">
        {t('admin.dbPreviewLoading')}
      </div>
    );
  }
  if (error) {
    return (
      <div
        role="alert"
        className="p-3 rounded-lg bg-[var(--status-critical-bg)] border border-[var(--status-critical)]/30 text-xs text-[var(--status-critical)]"
      >
        {t('admin.dbPreviewError')}: {error}
      </div>
    );
  }
  if (!preview) return null;
  const cmdbItems = preview.tables.find((row) => row.table === 'cmdb_items');

  return (
    <div className="space-y-3 border border-[var(--border-color)] rounded-lg p-3 bg-[var(--bg-subtle)]/40">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold">{t('admin.dbPreviewTitle')}</span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[var(--text-secondary)]">
            {t('admin.dbPreviewExportedAt')}: {formatDateTime(preview.exportedAt)}
          </span>
          {preview.checksumVerified && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--status-ok-bg)] text-[var(--status-ok)] font-medium">
              <CheckCircle2 size={11} /> {t('admin.dbPreviewChecksumOk')}
            </span>
          )}
          <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] font-medium">
            {preview.includeSecrets
              ? t('admin.dbPreviewSecretsIncluded')
              : t('admin.dbPreviewSecretsExcluded')}
          </span>
        </div>
      </div>

      {preview.warnings.length > 0 && (
        <div className="space-y-1">
          {preview.warnings.map((w) => (
            <div
              key={w.code}
              className="flex items-start gap-1.5 text-[11px] p-2 rounded bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300"
            >
              <AlertTriangle size={13} className="shrink-0 mt-0.5" />
              <span>
                {t(`admin.dbWarning.${w.code}`, {
                  defaultValue: w.message,
                  current: cmdbItems?.currentRows,
                  backup: cmdbItems?.backupRows,
                })}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="max-h-52 overflow-y-auto border border-[var(--border-color)] rounded bg-[var(--bg-surface)]">
        <table className="w-full text-[11px] text-left">
          <thead className="bg-[var(--bg-subtle)] text-[var(--text-secondary)] uppercase sticky top-0">
            <tr>
              <th className="px-2.5 py-1.5">{t('admin.dbPreviewColTable')}</th>
              <th className="px-2.5 py-1.5 text-right">{t('admin.dbPreviewColCurrent')}</th>
              <th className="px-2.5 py-1.5 text-right">{t('admin.dbPreviewColBackup')}</th>
              <th className="px-2.5 py-1.5 text-right">{t('admin.dbPreviewColDelta')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-color)]">
            {preview.tables.map((row) => (
              <tr key={row.table}>
                <td className="px-2.5 py-1 font-mono">{row.table}</td>
                <td className="px-2.5 py-1 text-right tabular-nums">{row.currentRows}</td>
                <td className="px-2.5 py-1 text-right tabular-nums font-medium">
                  {row.backupRows}
                </td>
                <td
                  className={`px-2.5 py-1 text-right tabular-nums font-semibold ${
                    row.delta > 0
                      ? 'text-[var(--status-ok)]'
                      : row.delta < 0
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {row.delta > 0 ? `+${row.delta}` : row.delta}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {preview.tables.some((row) => row.table === 'audit_logs') && (
        <p className="text-[11px] text-[var(--text-secondary)]">{t('admin.dbPreviewAuditMerge')}</p>
      )}
    </div>
  );
}
