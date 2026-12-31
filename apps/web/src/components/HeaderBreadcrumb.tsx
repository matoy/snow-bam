import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import type { BreadcrumbItem } from '../lib/breadcrumbs';

interface HeaderBreadcrumbProps {
  items: BreadcrumbItem[];
  className?: string;
}

export function HeaderBreadcrumb({ items, className }: HeaderBreadcrumbProps) {
  const { t } = useTranslation();

  if (items.length < 2) return null;

  return (
    <nav aria-label={t('nav.breadcrumb')} className={className}>
      <ol className="flex items-center gap-1 min-w-0 text-xs sm:text-sm">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <Fragment key={`${idx}-${item.to ?? item.label}`}>
              {idx > 0 && (
                <li aria-hidden="true" className="shrink-0 flex items-center">
                  <ChevronRight size={14} className="text-[var(--text-secondary)]/70" />
                </li>
              )}
              <li className="min-w-0 flex items-center">
                {!isLast && item.to ? (
                  <Link
                    to={item.to}
                    title={item.label}
                    className="truncate max-w-[140px] lg:max-w-[180px] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:underline whitespace-nowrap"
                  >
                    {item.label}
                  </Link>
                ) : (
                  <span
                    aria-current={isLast ? 'page' : undefined}
                    title={item.label}
                    className={`truncate max-w-[180px] lg:max-w-[240px] whitespace-nowrap ${
                      isLast
                        ? 'font-semibold text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {item.label}
                  </span>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
