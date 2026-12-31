import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';

export function CreateDomainForm({
  value,
  onChange,
  onSubmit,
  isPending,
}: {
  value: string;
  onChange: (next: string) => void;
  onSubmit: () => void;
  isPending: boolean;
}) {
  const { t } = useTranslation();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSubmit();
      }}
      className="flex gap-2"
    >
      <input
        aria-label={t('governance.createDomain')}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('governance.createDomain')}
        className="input-field text-sm"
      />
      <button
        type="submit"
        disabled={!value.trim() || isPending}
        className="btn-primary text-xs inline-flex items-center gap-1 cursor-pointer"
      >
        <Plus size={14} /> {t('common.add')}
      </button>
    </form>
  );
}
