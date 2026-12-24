import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AppOption } from './types';

interface AppAssignPickerProps {
  apps: AppOption[];
  assignedIds: string[];
  onSelect: (appItemId: string) => void;
  placeholder: string;
  disabled?: boolean;
}

export function AppAssignPicker({
  apps,
  assignedIds,
  onSelect,
  placeholder,
  disabled = false,
}: AppAssignPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const assignedSet = new Set(assignedIds);
  const q = query.trim().toLowerCase();
  const candidates = apps
    .filter((a) => !assignedSet.has(a.id))
    .filter(
      (a) => !q || a.name.toLowerCase().includes(q) || (a.itDomain ?? '').toLowerCase().includes(q),
    )
    .slice(0, 12);

  return (
    <div ref={ref} className="relative min-w-[200px]">
      <input
        type="text"
        value={query}
        disabled={disabled}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        className="input-field text-xs w-full"
      />
      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 mt-1 z-30 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-lg max-h-52 overflow-y-auto py-1"
        >
          {candidates.length === 0 ? (
            <div className="px-3 py-2 text-xs text-[var(--text-secondary)]">
              {t('governance.noAvailableApps')}
            </div>
          ) : (
            candidates.map((app) => (
              <button
                key={app.id}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => {
                  onSelect(app.id);
                  setQuery('');
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="font-medium truncate">{app.name}</span>
                {app.itDomain && (
                  <span className="text-[10px] text-[var(--text-secondary)] shrink-0">
                    {app.itDomain}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
