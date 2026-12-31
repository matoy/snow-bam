export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiFetchInit extends RequestInit {
  /** Background polling: does not count as user activity for the session idle timeout. */
  passive?: boolean;
}

export async function apiFetch<T>(path: string, options: ApiFetchInit = {}): Promise<T> {
  const { passive, ...init } = options;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...((init.headers as Record<string, string>) ?? {}),
  };
  if (passive) headers['X-Snow-Bam-Passive'] = '1';
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const resp = await fetch(path, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (resp.status === 204) {
    return undefined as T;
  }

  const contentType = resp.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json') ? await resp.json() : await resp.text();

  if (!resp.ok) {
    const msg =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${resp.status}`;
    throw new ApiError(resp.status, msg, data);
  }

  return data as T;
}
