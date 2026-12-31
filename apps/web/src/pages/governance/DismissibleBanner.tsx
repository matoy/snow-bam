import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';

const VARIANT_CLASSES = {
  status: 'border-[var(--status-ok)]/30 bg-[var(--status-ok-bg)] text-[var(--status-ok)]',
  alert:
    'border-[var(--status-critical)]/30 bg-[var(--status-critical-bg)] text-[var(--status-critical)]',
};

export function DismissibleBanner({
  role,
  message,
  onDismiss,
}: {
  role: 'status' | 'alert';
  message: string;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role={role}
      className={`p-3 rounded-lg border ${VARIANT_CLASSES[role]} text-xs flex items-center justify-between gap-2`}
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        className="p-0.5 hover:opacity-70 cursor-pointer"
        aria-label={t('common.close')}
      >
        <X size={14} />
      </button>
    </div>
  );
}
