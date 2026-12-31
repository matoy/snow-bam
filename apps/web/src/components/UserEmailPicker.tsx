import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UserPlus } from 'lucide-react';

export interface DirectoryUser {
  id: string;
  email: string;
  displayName: string;
  status: string;
}

interface UserEmailPickerProps {
  value: string;
  onChange: (email: string) => void;
  users: DirectoryUser[];
  excludeEmails?: string[];
  placeholder?: string;
  name?: string;
  required?: boolean;
  className?: string;
  ariaLabel?: string;
}

/**
 * Searchable user selector that lets managers pick an existing account OR type
 * a new email address to pre-provision an INVITED user before their first OIDC login.
 * Preserves anti-autofill attributes so browsers do not pre-fill saved credentials.
 */
export function UserEmailPicker({
  value,
  onChange,
  users,
  excludeEmails = [],
  placeholder,
  name = 'invite_user_picker',
  required = false,
  className = '',
  ariaLabel,
}: UserEmailPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const excluded = new Set(excludeEmails.map((e) => e.toLowerCase()));
  const query = value.trim().toLowerCase();

  const matches = users
    .filter((u) => !excluded.has(u.email.toLowerCase()))
    .filter(
      (u) =>
        !query ||
        u.email.toLowerCase().includes(query) ||
        u.displayName.toLowerCase().includes(query),
    )
    .slice(0, 8);

  const exactMatch = users.some((u) => u.email.toLowerCase() === query);
  const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
  const hasSuggestions = matches.length > 0 || (looksLikeEmail && !exactMatch);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <input
        type="text"
        role="combobox"
        aria-expanded={open && hasSuggestions}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={ariaLabel ?? placeholder}
        name={name}
        required={required}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        data-lpignore="true"
        data-1p-ignore="true"
        data-bwignore="true"
        data-form-type="other"
        value={value}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        placeholder={placeholder ?? t('governance.selectOrInviteUser')}
        className="input-field text-xs w-full"
      />

      {open && hasSuggestions && (
        <div
          id={listId}
          role="listbox"
          aria-label={ariaLabel ?? placeholder}
          className="absolute left-0 right-0 mt-1 z-30 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-lg max-h-56 overflow-y-auto py-1"
        >
          {matches.map((u) => (
            <button
              key={u.id}
              type="button"
              role="option"
              aria-selected={u.email.toLowerCase() === query}
              onClick={() => {
                onChange(u.email);
                setOpen(false);
              }}
              className="w-full text-left px-3 py-1.5 text-xs hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="font-medium truncate">{u.displayName}</div>
                <div className="text-[11px] text-[var(--text-secondary)] truncate">{u.email}</div>
              </div>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded font-semibold shrink-0 ${
                  u.status === 'INVITED'
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                {u.status}
              </span>
            </button>
          ))}

          {looksLikeEmail && !exactMatch && (
            <button
              type="button"
              onClick={() => {
                onChange(value.trim().toLowerCase());
                setOpen(false);
              }}
              className="w-full text-left px-3 py-1.5 text-xs border-t border-[var(--border-color)] hover:bg-[var(--accent-soft)] text-[var(--accent)] flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus size={13} />
              <span>
                {t('governance.inviteNewEmail')}: <strong>{value.trim().toLowerCase()}</strong>
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
