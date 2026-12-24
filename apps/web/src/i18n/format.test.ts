import { afterEach, describe, expect, it, vi } from 'vitest';
import { changeAppLanguage } from './index';
import { formatBytes, formatDateTime } from './format';

describe('locale formatting', () => {
  afterEach(() => {
    localStorage.clear();
    changeAppLanguage('en');
    vi.unstubAllGlobals();
  });

  it('formats dates and sizes in the selected language', () => {
    const options = { month: 'long', timeZone: 'UTC' } as const;
    expect(formatDateTime('2026-02-10T12:00:00Z', options)).toBe('February');
    expect(formatBytes(2048)).toBe('2.0 KB');
    changeAppLanguage('fr');
    expect(formatDateTime('2026-02-10T12:00:00Z', options)).toBe('février');
    expect(formatBytes(2048)).toBe('2,0 Ko');
  });

  it('uses the regional variant of the browser only when it matches the language', () => {
    vi.stubGlobal('navigator', { languages: ['de-CH', 'en-GB'] });
    const options = { dateStyle: 'short', timeZone: 'UTC' } as const;
    expect(formatDateTime('2026-02-10T12:00:00Z', options)).toBe('10/02/2026');
  });

  it('keeps empty and invalid dates readable', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('not-a-date')).toBe('not-a-date');
  });

  it('declares the stored language on the page at startup', async () => {
    localStorage.setItem('snow_bam_lang', 'de');
    document.documentElement.lang = '';
    vi.resetModules();
    await import('./index');
    expect(document.documentElement.lang).toBe('de');
  });
});
