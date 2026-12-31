import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  maxWidthClass?: string;
}

/**
 * Accessible native modal dialog wrapper following Modern Web Guidance:
 * - Uses `<dialog>.showModal()` for native top layer, inert backdrop, focus containment & Esc dismissal.
 * - Omits redundant role="dialog" / aria-modal attributes.
 * - Resets dialog.returnValue on close.
 */
export function ModalDialog({
  open,
  onClose,
  title,
  children,
  maxWidthClass = 'w-[560px]',
}: ModalDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { t } = useTranslation();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

  return (
    <dialog ref={ref} aria-labelledby={titleId} className={`app-dialog ${maxWidthClass}`}>
      <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-color)]">
        <h1 id={titleId} className="text-base font-semibold">
          {title}
        </h1>
        <button
          type="button"
          onClick={() => ref.current?.close()}
          className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
          aria-label={t('common.close')}
        >
          <X size={18} />
        </button>
      </div>
      <div className="p-5 max-h-[80vh] overflow-y-auto">{children}</div>
    </dialog>
  );
}
