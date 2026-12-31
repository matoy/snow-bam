import { useTranslation } from 'react-i18next';

interface SelectionBarProps {
  count: number;
  onClear: () => void;
}

export function SelectionBar({ count, onClear }: SelectionBarProps) {
  const { t } = useTranslation();

  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 surface-card shadow-xl px-4 py-2 flex flex-wrap items-center gap-3 text-xs">
      <span className="font-semibold">{t('canvas.multiSelected', { count })}</span>
      <button
        type="button"
        onClick={onClear}
        className="btn-secondary py-1 px-2.5 text-xs cursor-pointer"
      >
        {t('common.cancel')}
      </button>
    </div>
  );
}
