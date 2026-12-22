import { useTranslation } from 'react-i18next';
import { ShieldAlert } from 'lucide-react';
import type { DowntimePreviewResponse } from '@snow-bam/shared';
import { ModalDialog } from '../../components/ModalDialog';

interface OwnerSafeguardModalProps {
  open: boolean;
  onClose: () => void;
  preview: DowntimePreviewResponse | undefined;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  isPending: boolean;
  onConfirm: () => void;
}

export function OwnerSafeguardModal({
  open,
  onClose,
  preview,
  checked,
  onCheckedChange,
  isPending,
  onConfirm,
}: OwnerSafeguardModalProps) {
  const { t } = useTranslation();

  return (
    <ModalDialog open={open} onClose={onClose} title={t('downtime.safeguardTitle')}>
      <div className="space-y-4">
        <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/40 text-xs flex gap-2">
          <ShieldAlert size={18} className="text-amber-600 shrink-0" />
          <p>{t('downtime.safeguardBody')}</p>
        </div>

        <div className="bg-[var(--bg-subtle)] p-3 rounded-lg text-xs space-y-1.5">
          <div>
            <strong>{t('downtime.itOwner')}:</strong>{' '}
            {preview?.ownerCoordination.resolvedItOwnerName ?? '—'}{' '}
            {preview?.ownerCoordination.resolvedItOwnerEmail
              ? `<${preview.ownerCoordination.resolvedItOwnerEmail}>`
              : ''}
            {preview?.ownerCoordination.resolvedFromLevel &&
              preview.ownerCoordination.resolvedFromLevel !== 'none' && (
                <span className="ml-1 text-[10px] text-[var(--text-secondary)]">
                  ({preview.ownerCoordination.resolvedFromLevel} ·{' '}
                  {preview.ownerCoordination.resolvedFromField})
                </span>
              )}
          </div>
          {(preview?.ownerCoordination.teamManagers ?? []).length > 0 && (
            <div>
              <strong>{t('downtime.teamManagers')}:</strong>{' '}
              {preview?.ownerCoordination.teamManagers.map((m) => m.email).join(', ')}
            </div>
          )}
        </div>

        <label className="flex items-start gap-2.5 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => onCheckedChange(e.target.checked)}
            className="mt-0.5"
          />
          <span>{t('downtime.safeguardCheckbox')}</span>
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="btn-secondary text-sm cursor-pointer"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={!checked || isPending}
            onClick={onConfirm}
            className="btn-primary text-sm cursor-pointer"
          >
            {t('common.confirm')}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
