import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UiBrandingConfigSchema, type AuthUser } from '@snow-bam/shared';
import '../i18n';
import { ThemeProvider } from '../lib/theme';
import { ToastProvider } from './ToastProvider';
import { ADMIN_USER, READER_USER, mockApi, renderPage } from '../test/page';
import { Layout } from './Layout';

const adminUser: AuthUser = {
  id: 'u-1',
  email: 'admin@example.com',
  displayName: 'Admin User',
  status: 'ACTIVE',
  globalRole: 'GLOBAL_ADMIN',
  isLocalAccount: true,
  oidcBound: false,
  locale: 'en',
  theme: 'light',
  domainMemberships: [],
  teamMemberships: [],
};

describe('Layout', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders navigation, opens notifications and help drawer, and triggers logout', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/v1/notifications')) {
        return new Response(JSON.stringify({ unreadCount: 0, items: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          preset: 'indigo-modern',
          appTitle: 'Snow-BAM',
          primaryColor: '#4f46e5',
          primaryHoverColor: '#4338ca',
          darkPrimaryColor: '#6366f1',
          darkPrimaryHoverColor: '#818cf8',
          accentSecondaryColor: '',
          logoDataUrl: '',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onLogout = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <ThemeProvider>
            <ToastProvider>
              <Layout user={adminUser} onLogout={onLogout}>
                <div>Main Workspace Content</div>
              </Layout>
            </ToastProvider>
          </ThemeProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByText('Main Workspace Content')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Admin Settings/i }).length).toBeGreaterThanOrEqual(
      1,
    );

    await user.click(screen.getByRole('button', { name: /Page Help/i }));
    expect(screen.getByRole('complementary', { name: /Page Help/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Toggle Dark Mode/i }));
    await user.click(screen.getByRole('button', { name: /Notifications/i }));

    await user.click(screen.getByRole('button', { name: /Sign Out/i }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  const renderLayout = (user: AuthUser) =>
    renderPage(
      <ThemeProvider>
        <Layout user={user} onLogout={vi.fn()}>
          content
        </Layout>
      </ThemeProvider>,
    );

  it('counts unread notifications and marks them as read', async () => {
    const user = userEvent.setup();
    const item = {
      id: '1',
      title: 'Downtime applied',
      body: 'CHG1',
      category: 'downtime',
      environmentId: null,
      chgNumber: 'CHG1',
      createdAt: '2030-01-01T00:00:00Z',
    };
    let readAt: string | null = null;
    mockApi({
      'GET /api/v1/branding': UiBrandingConfigSchema.parse({}),
      'GET /api/v1/notifications': () => ({
        unreadCount: readAt ? 0 : 1,
        items: [{ ...item, readAt }],
      }),
      'POST /api/v1/notifications/read-all': () => {
        readAt = '2030-01-02T00:00:00Z';
        return { ok: true };
      },
    });
    renderLayout(READER_USER);
    await user.click(await screen.findByRole('button', { name: 'Notifications 1' }));
    expect(screen.getByText('Downtime applied')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Mark all/i }));
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mark all/i })).not.toBeInTheDocument();
  });

  it('lets an administrator find and impersonate another user', async () => {
    const user = userEvent.setup();
    const candidate = { status: 'ACTIVE', globalRole: null };
    const requests = mockApi({
      'GET /api/v1/branding': UiBrandingConfigSchema.parse({}),
      'GET /api/v1/notifications': { unreadCount: 0, items: [] },
      'GET /api/v1/auth/impersonate/candidates': {
        users: [
          { ...candidate, id: 'a', email: 'ann@example.com', displayName: 'Ann' },
          { ...candidate, id: 'b', email: 'bob@example.com', displayName: 'Bob' },
        ],
      },
      'POST /api/v1/auth/impersonate': { user: READER_USER },
    });
    renderLayout(ADMIN_USER);
    await user.click(screen.getByRole('button', { name: /impersonate/i }));
    const dialog = within(screen.getByRole('dialog'));
    await dialog.findByText('Ann');
    await user.type(dialog.getByRole('searchbox'), 'bob');
    expect(dialog.queryByText('Ann')).not.toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Impersonate' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(requests.find(({ route }) => route.startsWith('POST'))?.body).toEqual({ userId: 'b' });
  });

  it('hides breadcrumb on top-level routes and compacts nav tabs during domain drill-down', async () => {
    mockApi({
      'GET /api/v1/branding': UiBrandingConfigSchema.parse({}),
      'GET /api/v1/notifications': { unreadCount: 0, items: [] },
      'GET /api/v1/domains': {
        domains: [{ id: 'dom-1', name: 'Digital Commerce', teams: [] }],
      },
    });

    const { unmount } = renderPage(
      <ThemeProvider>
        <Layout user={READER_USER} onLogout={vi.fn()}>
          <div>Catalog</div>
        </Layout>
      </ThemeProvider>,
      '/',
    );
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument();
    const mainNavRoot = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(mainNavRoot).getByText('Domains')).not.toHaveClass('sr-only');
    unmount();

    renderPage(
      <ThemeProvider>
        <Layout user={READER_USER} onLogout={vi.fn()}>
          <div>Canvas</div>
        </Layout>
      </ThemeProvider>,
      '/environments/env-1?domainId=dom-1',
    );

    const breadcrumbs = await screen.findAllByRole('navigation', { name: 'Breadcrumb' });
    expect(breadcrumbs.length).toBeGreaterThanOrEqual(1);
    expect(
      await within(breadcrumbs[0]!).findByRole('link', { name: 'Digital Commerce' }),
    ).toHaveAttribute('href', '/?domainId=dom-1');
    const mainNav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(mainNav).getByText('Domains')).toHaveClass('sr-only');
    expect(within(mainNav).getByRole('link', { name: 'Domains' })).toHaveClass(
      'bg-[var(--accent-soft)]',
    );
  });
});
