import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import fr from './locales/fr.json';
import es from './locales/es.json';
import de from './locales/de.json';

function flattenKeys(obj: Record<string, unknown>, prefix = ''): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [childKey, childVal] of flattenKeys(value as Record<string, unknown>, fullKey)) {
        result.set(childKey, childVal);
      }
    } else {
      result.set(fullKey, typeof value === 'string' ? value : String(value ?? ''));
    }
  }
  return result;
}

describe('i18n locale parity', () => {
  const base = flattenKeys(en as Record<string, unknown>);
  const baseKeys = Array.from(base.keys()).sort();

  const locales: Array<[string, Record<string, unknown>]> = [
    ['en', en as Record<string, unknown>],
    ['fr', fr as Record<string, unknown>],
    ['es', es as Record<string, unknown>],
    ['de', de as Record<string, unknown>],
  ];

  for (const [code, dict] of locales) {
    it(`locale "${code}" has no empty translation strings`, () => {
      const flat = flattenKeys(dict);
      const empties = Array.from(flat.entries())
        .filter(([, val]) => val.trim().length === 0)
        .map(([key]) => key);
      expect(empties).toEqual([]);
    });

    if (code !== 'en') {
      it(`locale "${code}" matches English keys exactly`, () => {
        const flat = flattenKeys(dict);
        const keys = Array.from(flat.keys()).sort();
        const missing = baseKeys.filter((k) => !flat.has(k));
        const extra = keys.filter((k) => !base.has(k));
        expect({ missing, extra }).toEqual({ missing: [], extra: [] });
      });
    }
  }
});
