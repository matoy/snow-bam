import i18n from './index';

/** Keeps the browser's regional variant (en-GB, fr-CA...) when it matches the selected language. */
function activeLocale(): string {
  const language = i18n.resolvedLanguage ?? 'en';
  return navigator.languages.find((tag) => tag.split('-')[0] === language) ?? language;
}

export function formatDateTime(
  value: string | null | undefined,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'short', timeStyle: 'medium' },
): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(activeLocale(), options);
}

export function formatBytes(bytes: number): string {
  const format = (value: number, unit: string, digits: number) =>
    `${value.toLocaleString(activeLocale(), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })} ${unit}`;
  if (bytes < 1024) return format(bytes, i18n.t('common.unitB'), 0);
  if (bytes < 1024 * 1024) return format(bytes / 1024, i18n.t('common.unitKb'), 1);
  return format(bytes / (1024 * 1024), i18n.t('common.unitMb'), 2);
}
