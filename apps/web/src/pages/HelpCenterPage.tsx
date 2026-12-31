import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, Search } from 'lucide-react';
import type { SupportedLocale } from '@snow-bam/shared';
import { HELP_TOPICS } from '../data/helpContent';

export function HelpCenterPage() {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const lang = (
    ['en', 'fr', 'es', 'de'].includes(i18n.language) ? i18n.language : 'en'
  ) as SupportedLocale;

  const filtered = HELP_TOPICS.filter((topic) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const text = [topic.title[lang], topic.summary[lang], ...topic.steps[lang]]
      .join(' ')
      .toLowerCase();
    return text.includes(q);
  });

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <BookOpen size={22} />
          {t('help.title')}
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">{t('help.subtitle')}</p>
      </div>

      <div className="relative max-w-md">
        <Search
          size={16}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
        />
        <input
          aria-label={t('help.searchPlaceholder')}
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('help.searchPlaceholder')}
          className="input-field w-full pl-9"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.map((topic) => (
          <article key={topic.id} className="surface-card p-5 space-y-3">
            <h2 className="font-semibold text-base">{topic.title[lang]}</h2>
            <p className="text-xs text-[var(--text-secondary)]">{topic.summary[lang]}</p>
            <ol className="list-decimal list-inside space-y-1.5 text-xs">
              {topic.steps[lang].map((s, idx) => (
                <li key={idx}>{s}</li>
              ))}
            </ol>
          </article>
        ))}
      </div>
    </div>
  );
}
