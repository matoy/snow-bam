import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';

interface ResetPendingBannerProps {
  resetBindings: boolean;
  isSaving: boolean;
  onCancel: () => void;
  onSave: () => void;
}

export function ResetPendingBanner({
  resetBindings,
  isSaving,
  onCancel,
  onSave,
}: ResetPendingBannerProps) {
  const { t } = useTranslation();

  return (
    <div
      role="status"
      className="bg-amber-50 dark:bg-amber-950/50 border-b border-amber-300 dark:border-amber-800 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200"
    >
      <div className="inline-flex items-center gap-2">
        <AlertTriangle size={14} className="shrink-0" />
        <span>
          {t('canvas.resetPendingBanner')}
          {resetBindings ? ` ${t('canvas.resetPendingBindingsNote')}` : ''}
        </span>
      </div>
      <div className="inline-flex items-center gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          className="btn-secondary py-1 px-2.5 text-xs cursor-pointer"
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={isSaving}
          className="btn-primary py-1 px-2.5 text-xs cursor-pointer"
        >
          {t('canvas.saveLayout')}
        </button>
      </div>
    </div>
  );
}
