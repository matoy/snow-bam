/**
 * Validates that a URL uses http: or https: scheme (prevents javascript:, data:, file: injection).
 */
export function sanitizeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}
