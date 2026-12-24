import type { FullConfig } from '@playwright/test';

/**
 * The suite relies on mock connector fixtures (e.g. CHG0012345 only exists in mock ServiceNow),
 * so fail fast with an explicit message instead of letting individual tests fail confusingly.
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL ?? 'http://127.0.0.1:8080';
  const origin = new URL(baseURL).origin;

  const login = await fetch(new URL('/api/v1/auth/login', baseURL), {
    method: 'POST',
    // Same-origin header satisfies the API's Origin-based CSRF check
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({
      email: process.env.E2E_ADMIN_EMAIL ?? 'admin@example.com',
      password: process.env.E2E_ADMIN_PASSWORD ?? 'AdminPassword123!',
    }),
  });
  if (!login.ok) {
    throw new Error(
      `E2E global setup: admin login to ${origin} failed with HTTP ${login.status}. ` +
        'Check E2E_BASE_URL, E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD.',
    );
  }
  const cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

  const settings = await fetch(new URL('/api/v1/admin/settings', baseURL), {
    headers: { cookie },
  });
  if (!settings.ok) {
    throw new Error(
      `E2E global setup: GET /api/v1/admin/settings failed with HTTP ${settings.status}.`,
    );
  }
  const { connectorMode } = (await settings.json()) as { connectorMode?: string };
  if (connectorMode !== 'mock') {
    throw new Error(
      `E2E tests require mock connectors; current mode: ${connectorMode ?? 'unknown'} on ${origin}. ` +
        'Switch the instance to mock connectors in the admin settings before running Playwright.',
    );
  }
}
