import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import type { AuthUser } from '@snow-bam/shared';
import { ToastProvider } from '../components/ToastProvider';

export interface ApiRequest {
  route: string;
  query: string;
  body: unknown;
}

/** Response body per `METHOD /path`; a function may return a `Response` to simulate an error. */
export type ApiRoutes = Record<string, unknown>;

/** Replaces `fetch` so that pages run against the real API client, and records the requests. */
export function mockApi(routes: ApiRoutes): ApiRequest[] {
  const requests: ApiRequest[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init: RequestInit = {}) => {
      const url = new URL(input, 'http://localhost');
      const request: ApiRequest = {
        route: `${init.method ?? 'GET'} ${url.pathname}`,
        query: url.search,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      requests.push(request);
      if (!(request.route in routes)) {
        return Promise.resolve(
          Response.json({ error: `No mock: ${request.route}` }, { status: 404 }),
        );
      }
      const handler = routes[request.route];
      const result: unknown = typeof handler === 'function' ? handler(request) : handler;
      return Promise.resolve(result instanceof Response ? result : Response.json(result));
    }),
  );
  return requests;
}

export function renderPage(ui: ReactNode, url = '/') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

export const ADMIN_USER: AuthUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'admin@example.com',
  displayName: 'Admin',
  status: 'ACTIVE',
  globalRole: 'GLOBAL_ADMIN',
  isLocalAccount: true,
  oidcBound: false,
  locale: 'en',
  theme: 'light',
  domainMemberships: [],
  teamMemberships: [],
};

export const READER_USER: AuthUser = {
  ...ADMIN_USER,
  id: '00000000-0000-4000-8000-000000000002',
  email: 'reader@example.com',
  displayName: 'Reader',
  globalRole: 'GLOBAL_READER',
};
