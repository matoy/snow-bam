import { useTranslation } from 'react-i18next';
import { Download, RotateCcw, Trash2 } from 'lucide-react';
import { formatBytes, formatDateTime } from '../../i18n/format';
import type { SnapshotRow } from './types';

interface SnapshotTableProps {
  snapshots: SnapshotRow[];
  onRestore: (snapshot: SnapshotRow) => void;
  onDelete: (id: string) => void;
}

export function SnapshotTable({ snapshots, onRestore, onDelete }: SnapshotTableProps) {
  const { t } = useTranslation();

  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={t('admin.dbSnapshotsTitle')}
      className="overflow-x-auto border border-[var(--border-color)] rounded-lg"
    >
      <table className="w-full text-xs text-left">
        <thead className="bg-[var(--bg-subtle)] uppercase text-[var(--text-secondary)]">
          <tr>
            <th className="px-3 py-2">{t('sync.colStarted')}</th>
            <th className="px-3 py-2">{t('governance.nameLabel')}</th>
            <th className="px-3 py-2">{t('admin.dbColTrigger')}</th>
            <th className="px-3 py-2">{t('admin.dbColSize')}</th>
            <th className="px-3 py-2">{t('admin.dbColSecrets')}</th>
            <th className="px-3 py-2 text-right">{t('common.actions')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-color)]">
          {snapshots.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-3 py-4 text-center text-[var(--text-secondary)]">
                {t('admin.dbNoSnapshots')}
              </td>
            </tr>
          ) : (
            snapshots.map((snap) => (
              <tr key={snap.id}>
                <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(snap.createdAt)}</td>
                <td className="px-3 py-2 font-medium">{snap.label}</td>
                <td className="px-3 py-2 uppercase text-[10px] font-semibold">
                  {t(`admin.dbTrigger.${snap.trigger}`, snap.trigger)}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{formatBytes(snap.sizeBytes)}</td>
                <td className="px-3 py-2">
                  {snap.includeSecrets ? t('common.yes') : t('common.no')}
                </td>
                <td className="px-3 py-2 text-right">
                  <div className="inline-flex items-center gap-1.5">
                    <a
                      href={`/api/v1/admin/db/snapshots/${snap.id}/download`}
                      className="btn-secondary text-[11px] py-1 px-2 inline-flex items-center gap-1"
                    >
                      <Download size={11} /> .json.gz
                    </a>
                    <button
                      type="button"
                      onClick={() => onRestore(snap)}
                      className="btn-secondary text-[11px] py-1 px-2 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw size={11} /> {t('admin.dbRestore')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(snap.id)}
                      className="p-1.5 rounded text-[var(--text-secondary)] hover:bg-[var(--status-critical-bg)] hover:text-[var(--status-critical)] cursor-pointer"
                      aria-label={t('admin.dbDeleteSnapshot', { name: snap.label })}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
