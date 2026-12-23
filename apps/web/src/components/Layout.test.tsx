import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AuthUser } from '@snow-bam/shared';
import '../i18n';
import { ThemeProvider } from '../lib/theme';
import { ToastProvider } from './ToastProvider';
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
});
