import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ToastContext, type ToastItem, type ToastTone } from '../lib/toast-context';

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Map<number, number>>(new Map());

  const dismissToast = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (tone: ToastTone, message: string, durationMs = 4000) => {
      const id = nextIdRef.current++;
      setToasts((prev) => [...prev.slice(-4), { id, tone, message }]);
      const timer = window.setTimeout(() => {
        dismissToast(id);
      }, durationMs);
      timersRef.current.set(id, timer);
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="false"
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-2 sm:px-0"
      >
        {toasts.map((item) => {
          const Icon =
            item.tone === 'success' ? CheckCircle2 : item.tone === 'error' ? XCircle : Info;
          const borderClass =
            item.tone === 'success'
              ? 'border-emerald-500/40'
              : item.tone === 'error'
                ? 'border-red-500/40'
                : 'border-[var(--border-color)]';
          const iconClass =
            item.tone === 'success'
              ? 'text-emerald-600'
              : item.tone === 'error'
                ? 'text-red-600'
                : 'text-[var(--accent)]';

          return (
            <div
              key={item.id}
              className={`pointer-events-auto surface-card border ${borderClass} shadow-lg px-3.5 py-2.5 flex items-start gap-2.5 text-xs`}
            >
              <Icon size={15} className={`${iconClass} shrink-0 mt-0.5`} />
              <span className="flex-1 break-words">{item.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                className="p-0.5 rounded hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)] shrink-0"
                aria-label={t('common.close')}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
