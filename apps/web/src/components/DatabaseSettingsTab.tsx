import { useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Cloud, Database, Download, RefreshCw, Save, Upload } from 'lucide-react';
import type { DbSnapshotConfig } from '@snow-bam/shared';
import { formatBytes, formatDateTime } from '../i18n/format';
import { apiFetch } from '../lib/api';
import { BackupConfirmDialog, type BackupPreviewState } from './database/BackupConfirmDialog';
import { SnapshotTable } from './database/SnapshotTable';
import type { BackupPreviewData, PendingImport, SnapshotRow } from './database/types';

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

interface OffsiteSnapshotRow {
  name: string;
  sizeBytes: number;
  lastModified: string;
  trigger: string;
}

interface OffsiteSnapshotsResponse {
  configured: boolean;
  snapshots: OffsiteSnapshotRow[];
}

const IMPORT_URL = '/api/v1/admin/db/import';
const EMPTY_PREVIEW: BackupPreviewState = { loading: false, error: null, data: null };

export function DatabaseSettingsTab({ initialConfig, schedulerInfo, onMessage }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const [cfg, setCfg] = useState<DbSnapshotConfig>(initialConfig);
  const [prevInitial, setPrevInitial] = useState<DbSnapshotConfig>(initialConfig);
  const [exportIncludeSecrets, setExportIncludeSecrets] = useState(false);
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<SnapshotRow | null>(null);
  const [confirmOffsiteRestore, setConfirmOffsiteRestore] = useState<OffsiteSnapshotRow | null>(
    null,
  );
  const [preview, setPreview] = useState<BackupPreviewState>(EMPTY_PREVIEW);
  const schedulerState = schedulerInfo?.running ? 'running' : (schedulerInfo?.lastStatus ?? 'idle');

  if (initialConfig !== prevInitial) {
    setPrevInitial(initialConfig);
    setCfg(initialConfig);
  }

  const snapshotsQuery = useQuery({
    queryKey: ['admin-db-snapshots'],
    queryFn: () => apiFetch<SnapshotRow[]>('/api/v1/admin/db/snapshots'),
  });

  const offsiteQuery = useQuery({
    queryKey: ['admin-db-offsite-snapshots'],
    queryFn: () => apiFetch<OffsiteSnapshotsResponse>('/api/v1/admin/db/offsite-snapshots'),
  });

  const reportError = (err: unknown) =>
    onMessage(false, err instanceof Error ? err.message : t('common.error'));

  const runBusy = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };

  const loadPreview = async (request: () => Promise<BackupPreviewData>) => {
    setPreview({ loading: true, error: null, data: null });
    try {
      setPreview({ loading: false, error: null, data: await request() });
    } catch (err) {
      setPreview({
        loading: false,
        error: err instanceof Error ? err.message : t('common.error'),
        data: null,
      });
    }
  };

  const closeDialogs = () => {
    setPendingImport(null);
    setConfirmRestore(null);
    setConfirmOffsiteRestore(null);
    setPreview(EMPTY_PREVIEW);
  };

  const sendBackup = async <T,>(url: string, backup: PendingImport): Promise<T> => {
    if (backup.kind === 'json') {
      return apiFetch<T>(url, { method: 'POST', body: JSON.stringify(backup.payload) });
    }
    const resp = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/gzip' },
      body: backup.bytes,
    });
    if (!resp.ok) {
      const json = (await resp.json().catch(() => null)) as { error?: string } | null;
      throw new Error(json?.error ?? t('admin.dbHttpError', { status: resp.status }));
    }
    return (await resp.json()) as T;
  };

  const handleSaveConfig = () =>
    runBusy(async () => {
      await apiFetch('/api/v1/admin/settings/db-snapshots', {
        method: 'PUT',
        body: JSON.stringify(cfg),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-system'] }),
      ]);
      onMessage(true, t('admin.dbSnapshotConfigSaved'));
    });

  const handleCreateSnapshot = () =>
    runBusy(async () => {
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
    });

  const handleExportDownload = async () => {
    try {
      const resp = await fetch(`/api/v1/admin/db/export?includeSecrets=${exportIncludeSecrets}`, {
        credentials: 'include',
      });
      if (!resp.ok) throw new Error(t('admin.dbHttpError', { status: resp.status }));
      const blob = await resp.blob();
      const match = /filename="([^"]+)"/.exec(resp.headers.get('content-disposition') ?? '');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = match?.[1] ?? 'snow-bam-backup.json.gz';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      reportError(err);
    }
  };

  const handleFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let candidate: PendingImport;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
      candidate = isGzip
        ? { name: file.name, kind: 'gzip', bytes }
        : {
            name: file.name,
            kind: 'json',
            payload: JSON.parse(new TextDecoder('utf-8').decode(bytes)) as unknown,
          };
    } catch {
      onMessage(false, t('admin.dbImportInvalidJson'));
      return;
    }
    setPendingImport(candidate);
    await loadPreview(() => sendBackup<BackupPreviewData>(`${IMPORT_URL}/preview`, candidate));
  };

  const openRestoreModal = async (snap: SnapshotRow) => {
    setConfirmRestore(snap);
    await loadPreview(() =>
      apiFetch<BackupPreviewData>(`/api/v1/admin/db/snapshots/${snap.id}/preview`),
    );
  };

  const openOffsiteRestoreModal = async (blob: OffsiteSnapshotRow) => {
    setConfirmOffsiteRestore(blob);
    await loadPreview(() =>
      apiFetch<BackupPreviewData>(
        `/api/v1/admin/db/offsite-snapshots/${encodeURIComponent(blob.name)}/preview`,
      ),
    );
  };

  const finishRestore = async () => {
    closeDialogs();
    await queryClient.invalidateQueries();
    onMessage(true, t('admin.dbImportSuccess'));
  };

  const executeImport = (backup: PendingImport) =>
    runBusy(async () => {
      await sendBackup(IMPORT_URL, backup);
      await finishRestore();
    });

  const executeRestore = (snap: SnapshotRow) =>
    runBusy(async () => {
      await apiFetch(`/api/v1/admin/db/snapshots/${snap.id}/restore`, { method: 'POST' });
      await finishRestore();
    });

  const executeOffsiteRestore = (blob: OffsiteSnapshotRow) =>
    runBusy(async () => {
      await apiFetch(
        `/api/v1/admin/db/offsite-snapshots/${encodeURIComponent(blob.name)}/restore`,
        { method: 'POST' },
      );
      await finishRestore();
    });

  const handleDeleteSnapshot = async (id: string) => {
    try {
      await apiFetch(`/api/v1/admin/db/snapshots/${id}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['admin-db-snapshots'] });
    } catch (err) {
      reportError(err);
    }
  };

  return (
    <div className="space-y-4">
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

      <div className="surface-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">{t('admin.dbSnapshotsTitle')}</h2>
            <p className="text-xs text-[var(--text-secondary)]">{t('admin.dbSnapshotsSubtitle')}</p>
          </div>
          {schedulerInfo && (
            <span className="px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[10px] font-semibold uppercase">
              {t(`runStatus.${schedulerState}`, schedulerState)}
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
            <label
              className="block text-[11px] text-[var(--text-secondary)] mb-1"
              htmlFor="database-settings-tab-dbIntervalHours"
            >
              {t('admin.dbIntervalHours')}
            </label>
            <input
              id="database-settings-tab-dbIntervalHours"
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
            <label
              className="block text-[11px] text-[var(--text-secondary)] mb-1"
              htmlFor="database-settings-tab-dbMaxSnapshots"
            >
              {t('admin.dbMaxSnapshots')}
            </label>
            <input
              id="database-settings-tab-dbMaxSnapshots"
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
              {t('admin.lastRun')}: {formatDateTime(schedulerInfo.lastRunAt)}
            </span>
            <span>
              {t('admin.nextRun')}: {formatDateTime(schedulerInfo.nextRunAt)}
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
            aria-label={t('admin.dbSnapshotLabelPlaceholder')}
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

        <SnapshotTable
          snapshots={snapshotsQuery.data ?? []}
          onRestore={(snap) => void openRestoreModal(snap)}
          onDelete={(id) => void handleDeleteSnapshot(id)}
        />
      </div>

      {offsiteQuery.data?.configured && (
        <div className="surface-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Cloud size={15} /> {t('admin.dbOffsiteTitle')}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {t('admin.dbOffsiteSubtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void offsiteQuery.refetch()}
              disabled={offsiteQuery.isFetching}
              className="btn-secondary text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} className={offsiteQuery.isFetching ? 'animate-spin' : ''} />
              {t('common.refresh')}
            </button>
          </div>
          {offsiteQuery.isError ? (
            <p className="text-xs text-red-700 dark:text-red-400">
              {offsiteQuery.error instanceof Error ? offsiteQuery.error.message : t('common.error')}
            </p>
          ) : offsiteQuery.data.snapshots.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">{t('admin.dbOffsiteEmpty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-color)] text-left text-[var(--text-secondary)]">
                    <th className="py-2 pr-3 font-medium">{t('admin.dbOffsiteColName')}</th>
                    <th className="py-2 pr-3 font-medium">{t('admin.dbOffsiteColTrigger')}</th>
                    <th className="py-2 pr-3 font-medium">{t('admin.dbOffsiteColDate')}</th>
                    <th className="py-2 pr-3 font-medium">{t('admin.dbOffsiteColSize')}</th>
                    <th className="py-2 text-right font-medium">
                      {t('admin.dbOffsiteColActions')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-color)]">
                  {offsiteQuery.data.snapshots.map((blob) => (
                    <tr key={blob.name}>
                      <td className="py-2 pr-3 font-mono text-[11px]">{blob.name}</td>
                      <td className="py-2 pr-3">
                        {t(`admin.dbTrigger.${blob.trigger}`, blob.trigger)}
                      </td>
                      <td className="py-2 pr-3">{formatDateTime(blob.lastModified)}</td>
                      <td className="py-2 pr-3">{formatBytes(blob.sizeBytes)}</td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void openOffsiteRestoreModal(blob)}
                          className="btn-secondary text-xs cursor-pointer"
                        >
                          {t('admin.dbRestore')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <BackupConfirmDialog
        open={Boolean(pendingImport)}
        title={t('admin.dbImportConfirmTitle')}
        body={t('admin.dbImportConfirmBody', { name: pendingImport?.name })}
        confirmLabel={t('admin.dbImport')}
        busy={busy}
        preview={preview}
        onClose={closeDialogs}
        onConfirm={() => pendingImport && void executeImport(pendingImport)}
      />
      <BackupConfirmDialog
        open={Boolean(confirmRestore)}
        title={t('admin.dbRestoreConfirmTitle')}
        body={t('admin.dbRestoreConfirmBody', { name: confirmRestore?.label })}
        confirmLabel={t('admin.dbRestore')}
        busy={busy}
        preview={preview}
        onClose={closeDialogs}
        onConfirm={() => confirmRestore && void executeRestore(confirmRestore)}
      />
      <BackupConfirmDialog
        open={Boolean(confirmOffsiteRestore)}
        title={t('admin.dbRestoreConfirmTitle')}
        body={t('admin.dbRestoreConfirmBody', { name: confirmOffsiteRestore?.name })}
        confirmLabel={t('admin.dbRestore')}
        busy={busy}
        preview={preview}
        onClose={closeDialogs}
        onConfirm={() => confirmOffsiteRestore && void executeOffsiteRestore(confirmOffsiteRestore)}
      />
    </div>
  );
}
