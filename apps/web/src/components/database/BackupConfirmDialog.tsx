import { useTranslation } from 'react-i18next';
import { ModalDialog } from '../ModalDialog';
import { BackupPreviewPanel } from './BackupPreviewPanel';
import type { BackupPreviewData } from './types';

export interface BackupPreviewState {
  loading: boolean;
  error: string | null;
  data: BackupPreviewData | null;
}

interface BackupConfirmDialogProps {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  busy: boolean;
  preview: BackupPreviewState;
  onClose: () => void;
  onConfirm: () => void;
}

export function BackupConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  busy,
  preview,
  onClose,
  onConfirm,
}: BackupConfirmDialogProps) {
  const { t } = useTranslation();

  return (
    <ModalDialog open={open} onClose={onClose} title={title} maxWidthClass="w-[680px]">
      {open && (
        <div className="space-y-4 text-sm">
          <p>{body}</p>
          <BackupPreviewPanel
            loading={preview.loading}
            error={preview.error}
            preview={preview.data}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary text-xs cursor-pointer"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={busy || preview.loading || Boolean(preview.error)}
              onClick={onConfirm}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      )}
    </ModalDialog>
  );
}
