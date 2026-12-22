import type { ReactNode } from 'react';
import type { TriStateFilterValue } from '@snow-bam/shared';

interface TriStateFilterProps {
  label: string;
  value: TriStateFilterValue;
  onChange: (next: TriStateFilterValue) => void;
  count?: number;
  icon?: ReactNode;
  accent?: 'blue' | 'purple';
  labels: {
    all: string;
    only: string;
    exclude: string;
  };
}

const OPTIONS: TriStateFilterValue[] = ['all', 'only', 'exclude'];

/**
 * Compact 3-state segmented control (All / Only / Hide) for supervision flags such as Downtime and ACK.
 */
export function TriStateFilter({
  label,
  value,
  onChange,
  count,
  icon,
  accent = 'blue',
  labels,
}: TriStateFilterProps) {
  const onlyActiveClass =
    accent === 'purple'
      ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/40 font-semibold'
      : 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/40 font-semibold';

  const getButtonClass = (opt: TriStateFilterValue) => {
    const active = value === opt;
    const base = 'px-2 py-0.5 text-[11px] rounded transition cursor-pointer border';
    if (!active) {
      return `${base} border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]`;
    }
    if (opt === 'only') return `${base} ${onlyActiveClass}`;
    if (opt === 'exclude') {
      return `${base} bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40 font-semibold`;
    }
    return `${base} bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-color)] font-semibold`;
  };

  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex flex-wrap items-center gap-1.5 px-2 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] text-xs"
    >
      <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)] pr-1">
        {icon}
        <span>{label}</span>
        {typeof count === 'number' && (
          <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-[var(--bg-subtle)] text-[var(--text-primary)] font-semibold">
            {count}
          </span>
        )}
      </span>
      <div className="inline-flex items-center gap-0.5">
        {OPTIONS.map((opt) => (
          <button
            key={opt}
            type="button"
            aria-pressed={value === opt}
            onClick={() => onChange(opt)}
            className={getButtonClass(opt)}
          >
            {labels[opt]}
          </button>
        ))}
      </div>
    </div>
  );
}
