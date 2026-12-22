import { useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, Download, RotateCcw, Save, Trash2, Upload } from 'lucide-react';
import type { DbSnapshotConfig } from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { ModalDialog } from './ModalDialog';

interface SnapshotRow {
  id: string;
  label: string;
  trigger: string;
  includeSecrets: boolean;
  sizeBytes: number;
  rowCounts: Record<string, number>;
  createdByEmail: string | null;
  createdAt: string;
}

interface SnapshotSchedulerInfo {
  enabled: boolean;
  intervalValue: number;
  intervalUnit: 'hours';
  running: boolean;
  lastRunAt: string | null;
  lastStatus: string;
  lastError: string | null;
  nextRunAt: string | null;
}

interface Props {
  initialConfig: DbSnapshotConfig;
  schedulerInfo?: SnapshotSchedulerInfo;
  onMessage: (ok: boolean, text: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DatabaseSettingsTab({ initialConfig, schedulerInfo, onMessage }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const [cfg, setCfg] = useState<DbSnapshotConfig>(initialConfig);
  const [prevInitial, setPrevInitial] = useState<DbSnapshotConfig>(initialConfig);
  const [exportIncludeSecrets, setExportIncludeSecrets] = useState(false);
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingImport, setPendingImport] = useState<
    | { name: string; kind: 'gzip'; bytes: Uint8Array<ArrayBuffer> }
    | { name: string; kind: 'json'; payload: unknown }
    | null
  >(null);
  const [confirmRestore, setConfirmRestore] = useState<SnapshotRow | null>(null);

  if (initialConfig !== prevInitial) {
    setPrevInitial(initialConfig);
    setCfg(initialConfig);
  }

  const snapshotsQuery = useQuery({
    queryKey: ['admin-db-snapshots'],
    queryFn: () => apiFetch<SnapshotRow[]>('/api/v1/admin/db/snapshots'),
  });

  const handleSaveConfig = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/v1/admin/settings/db-snapshots', {
        method: 'PUT',
        body: JSON.stringify(cfg),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-system'] }),
      ]);
      onMessage(true, t('admin.dbSnapshotConfigSaved'));
    } catch (err) {
      onMessage(false, err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSnapshot = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/v1/admin/db/snapshots', {
        method: 'POST',
        body: JSON.stringify({
          label: snapshotLabel.trim() || undefined,
          includeSecrets: cfg.includeSecrets,
        }),
      });
      setSnapshotLabel('');
      await queryClient.invalidateQueries({ queryKey: ['admin-db-snapshots'] });
      onMessage(true, t('admin.dbSnapshotCreated'));
    } catch (err) {
      onMessage(false, err instanceof Error ? err.message : 'Snapshot failed');
    } finally {
      setBusy(false);
    }
  };

  const handleExportDownload = async () => {
    try {
      const resp = await fetch(`/api/v1/admin/db/export?includeSecrets=${exportIncludeSecrets}`, {
        credentials: 'include',
      });
      if (!resp.ok) throw new Error(`Export failed (HTTP ${resp.status})`);
      const blob = await resp.blob();
      const cd = resp.headers.get('content-disposition') ?? '';
      const match = /filename="([^"]+)"/.exec(cd);
      const filename = match?.[1] ?? 'snow-bam-backup.json.gz';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onMessage(false, err instanceof Error ? err.message : 'Export failed');
    }
  };

  const handleFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
      if (isGzip) {
        setPendingImport({ name: file.name, kind: 'gzip', bytes });
        return;
      }
      const text = new TextDecoder('utf-8').decode(bytes);
      const payload = JSON.parse(text) as unknown;
      setPendingImport({ name: file.name, kind: 'json', payload });
    } catch {
      onMessage(false, t('admin.dbImportInvalidJson'));
    }
  };

  const executeImport = async () => {
    if (!pendingImport) return;
    setBusy(true);
    try {
      if (pendingImport.kind === 'gzip') {
        const resp = await fetch('/api/v1/admin/db/import', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/gzip' },
          body: pendingImport.bytes,
        });
        if (!resp.ok) {
          let errMsg = `Import failed (HTTP ${resp.status})`;
          try {
            const json = (await resp.json()) as { error?: string };
            if (json.error) errMsg = json.error;
          } catch {
            // Keep default HTTP error message
          }
          throw new Error(errMsg);
        }
      } else {
        await apiFetch('/api/v1/admin/db/import', {
          method: 'POST',
          body: JSON.stringify(pendingImport.payload),
        });
      }
      setPendingImport(null);
      await queryClient.invalidateQueries();
      onMessage(true, t('admin.dbImportSuccess'));
    } catch (err) {
      onMessage(false, err instanceof Error ? err.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  };

  const executeRestore = async (snap: SnapshotRow) => {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/admin/db/snapshots/${snap.id}/restore`, { method: 'POST' });
      setConfirmRestore(null);
      await queryClient.invalidateQueries();
      onMessage(true, t('admin.dbImportSuccess'));
    } catch (err) {
      onMessage(false, err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSnapshot = async (id: string) => {
    try {
      await apiFetch(`/api/v1/admin/db/snapshots/${id}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['admin-db-snapshots'] });
    } catch (err) {
      onMessage(false, err instanceof Error ? err.message : 'Delete failed');
    }
  };

  return (
    <div className="space-y-4">
      {/* Manual Export / Import */}
      <div className="surface-card p-6 space-y-4">
        <div>
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Database size={16} />
            {t('admin.dbBackupTitle')}
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-1">{t('admin.dbBackupSubtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={exportIncludeSecrets}
              onChange={(e) => setExportIncludeSecrets(e.target.checked)}
            />
            <span>{t('admin.dbIncludeSecrets')}</span>
          </label>
          <button
            type="button"
            onClick={() => void handleExportDownload()}
            className="btn-primary text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download size={13} />
            {t('admin.dbExport')}
          </button>
          <label className="btn-secondary text-xs inline-flex items-center gap-1.5 cursor-pointer">
            <Upload size={13} />
            {t('admin.dbImport')}
            <input
              type="file"
              accept=".json,.gz,.json.gz,application/json,application/gzip"
              onChange={(e) => void handleFileSelected(e)}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Recurring Snapshots Settings */}
      <div className="surface-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">{t('admin.dbSnapshotsTitle')}</h2>
            <p className="text-xs text-[var(--text-secondary)]">{t('admin.dbSnapshotsSubtitle')}</p>
          </div>
          {schedulerInfo && (
            <span className="px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[10px] font-semibold uppercase">
              {schedulerInfo.running ? 'running' : schedulerInfo.lastStatus}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs items-end">
          <label className="inline-flex items-center gap-2 font-medium h-9">
            <input
              type="checkbox"
              checked={cfg.enabled}
              onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })}
            />
            <span>{t('admin.dbAutoSnapshot')}</span>
          </label>
          <div>
            <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
              {t('admin.dbIntervalHours')}
            </label>
            <input
              type="number"
              min={1}
              max={720}
              value={cfg.intervalHours}
              onChange={(e) =>
                setCfg({ ...cfg, intervalHours: Math.max(1, Number(e.target.value) || 24) })
              }
              className="input-field w-full text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
              {t('admin.dbMaxSnapshots')}
            </label>
            <input
              type="number"
              min={1}
              max={50}
              value={cfg.maxSnapshots}
              onChange={(e) =>
                setCfg({
                  ...cfg,
                  maxSnapshots: Math.min(50, Math.max(1, Number(e.target.value) || 7)),
                })
              }
              className="input-field w-full text-xs"
            />
          </div>
          <label className="inline-flex items-center gap-2 h-9">
            <input
              type="checkbox"
              checked={cfg.includeSecrets}
              onChange={(e) => setCfg({ ...cfg, includeSecrets: e.target.checked })}
            />
            <span>{t('admin.dbIncludeSecrets')}</span>
          </label>
        </div>

        {schedulerInfo && (
          <div className="text-[11px] text-[var(--text-secondary)] flex flex-wrap gap-4">
            <span>
              {t('admin.lastRun')}:{' '}
              {schedulerInfo.lastRunAt ? new Date(schedulerInfo.lastRunAt).toLocaleString() : '—'}
            </span>
            <span>
              {t('admin.nextRun')}:{' '}
              {schedulerInfo.nextRunAt ? new Date(schedulerInfo.nextRunAt).toLocaleString() : '—'}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSaveConfig()}
            className="btn-primary text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save size={13} />
            {t('common.save')}
          </button>
          <input
            type="text"
            value={snapshotLabel}
            onChange={(e) => setSnapshotLabel(e.target.value)}
            placeholder={t('admin.dbSnapshotLabelPlaceholder')}
            className="input-field text-xs ml-auto min-w-[200px]"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCreateSnapshot()}
            className="btn-secondary text-xs cursor-pointer"
          >
            {t('admin.dbCreateSnapshotNow')}
          </button>
        </div>

        {/* Snapshots Table */}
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
                <th className="px-3 py-2">Trigger</th>
                <th className="px-3 py-2">Size</th>
                <th className="px-3 py-2">Secrets</th>
                <th className="px-3 py-2 text-right">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-color)]">
              {(snapshotsQuery.data ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-[var(--text-secondary)]">
                    {t('admin.dbNoSnapshots')}
                  </td>
                </tr>
              ) : (
                (snapshotsQuery.data ?? []).map((snap) => (
                  <tr key={snap.id}>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {new Date(snap.createdAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 font-medium">{snap.label}</td>
                    <td className="px-3 py-2 uppercase text-[10px] font-semibold">
                      {snap.trigger}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{formatBytes(snap.sizeBytes)}</td>
                    <td className="px-3 py-2">{snap.includeSecrets ? 'Yes' : 'No'}</td>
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
                          onClick={() => setConfirmRestore(snap)}
                          className="btn-secondary text-[11px] py-1 px-2 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw size={11} /> {t('admin.dbRestore')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSnapshot(snap.id)}
                          className="p-1.5 rounded text-[var(--text-secondary)] hover:bg-[var(--status-critical-bg)] hover:text-[var(--status-critical)] cursor-pointer"
                          aria-label={t('common.delete')}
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
      </div>

      {/* Confirm Import Modal */}
      <ModalDialog
        open={Boolean(pendingImport)}
        onClose={() => setPendingImport(null)}
        title={t('admin.dbImportConfirmTitle')}
      >
        {pendingImport && (
          <div className="space-y-4 text-sm">
            <p>{t('admin.dbImportConfirmBody', { name: pendingImport.name })}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingImport(null)}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void executeImport()}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
              >
                {t('admin.dbImport')}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Confirm Restore Modal */}
      <ModalDialog
        open={Boolean(confirmRestore)}
        onClose={() => setConfirmRestore(null)}
        title={t('admin.dbRestoreConfirmTitle')}
      >
        {confirmRestore && (
          <div className="space-y-4 text-sm">
            <p>{t('admin.dbRestoreConfirmBody', { name: confirmRestore.label })}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRestore(null)}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void executeRestore(confirmRestore)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
              >
                {t('admin.dbRestore')}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
