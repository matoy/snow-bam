import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';

interface TagListInputProps {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  mono?: boolean;
  className?: string;
  label: string;
}

/**
 * Chip-based list editor so operators can add/remove comma-separated values smoothly
 * without cursor or delimiter glitches while editing.
 */
export function TagListInput({
  value,
  onChange,
  placeholder,
  mono = false,
  className = '',
  label,
}: TagListInputProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');

  const commitDraft = (raw: string) => {
    const tokens = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0) return;
    const existingLower = new Set(value.map((v) => v.toLowerCase()));
    const next = [...value];
    for (const tok of tokens) {
      if (!existingLower.has(tok.toLowerCase())) {
        existingLower.add(tok.toLowerCase());
        next.push(tok);
      }
    }
    if (next.length !== value.length) onChange(next);
    setDraft('');
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      commitDraft(draft);
    } else if (e.key === 'Backspace' && draft === '' && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div
      className={`flex flex-wrap items-center gap-1 min-h-[28px] px-1.5 py-1 rounded border border-[var(--border-color)] bg-[var(--bg-surface)] focus-within:ring-1 focus-within:ring-[var(--accent)] ${className}`}
    >
      {value.map((tag, idx) => (
        <span
          key={`${tag}-${idx}`}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] leading-tight max-w-full ${mono ? 'font-mono' : 'font-medium'}`}
        >
          <span className="truncate max-w-[140px]" title={tag}>
            {tag}
          </span>
          <button
            type="button"
            onClick={() => onChange(value.filter((_, i) => i !== idx))}
            className="hover:text-red-600 cursor-pointer shrink-0"
            aria-label={t('common.removeItem', { name: tag })}
          >
            <X size={10} />
          </button>
        </span>
      ))}
      <input
        type="text"
        aria-label={label}
        value={draft}
        onChange={(e) => {
          const val = e.target.value;
          if (val.includes(',')) {
            commitDraft(val);
          } else {
            setDraft(val);
          }
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => commitDraft(draft)}
        placeholder={value.length === 0 ? placeholder : ''}
        className={`flex-1 min-w-[70px] bg-transparent outline-none text-[11px] px-0.5 ${mono ? 'font-mono' : ''}`}
      />
    </div>
  );
}
