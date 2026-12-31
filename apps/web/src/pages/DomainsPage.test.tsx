import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { AuthUser } from '@snow-bam/shared';
import '../i18n';
import { DomainsPage } from './DomainsPage';

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'user@example.com',
    displayName: 'Test User',
    status: 'ACTIVE',
    globalRole: null,
    isLocalAccount: false,
    oidcBound: true,
    locale: 'en',
    theme: 'light',
    domainMemberships: [],
    teamMemberships: [],
    ...overrides,
  };
}

const mockDomainsResponse = {
  availableUsedFor: [
    { value: 'Production', count: 1 },
    { value: 'Preprod', count: 1 },
  ],
  domains: [
    {
      id: 'dom-1',
      name: 'Digital Commerce',
      description: 'Customer-facing apps',
      snowItDomainFilter: 'Digital',
      updatedAt: '2026-12-30T10:00:00.000Z',
      canManage: false,
      canAssignApps: false,
      managers: [{ userId: 'u1', email: 'lead@example.com', displayName: 'Lead' }],
      memberCount: 2,
      teams: [{ id: 't1', name: 'Web Squad', description: null, memberCount: 2, appCount: 1 }],
      applications: [
        {
          id: 'app-1',
          sysId: 'ba-1',
          name: 'E-Commerce Storefront',
          itDomain: 'Digital',
          businessCriticality: '1 - Critical',
          operationalStatus: 'Operational',
          healthStatus: 'CRITICAL',
          inDowntime: false,
          acknowledged: false,
          degraded: false,
          environmentCount: 2,
          environments: [
            {
              id: 'env-1',
              name: 'Storefront Prod',
              usedFor: 'Production',
              healthStatus: 'OK',
              inDowntime: false,
              acknowledged: false,
              degraded: false,
            },
            {
              id: 'env-2',
              name: 'Storefront Preprod',
              usedFor: 'Preprod',
              healthStatus: 'CRITICAL',
              inDowntime: false,
              acknowledged: false,
              degraded: false,
            },
          ],
          teamIds: ['t1'],
          snowDeepLink: null,
        },
      ],
      health: {
        status: 'CRITICAL',
        total: 1,
        ok: 0,
        warning: 0,
        critical: 1,
        unmonitored: 0,
        degraded: 0,
        inDowntime: 0,
      },
    },
    {
      id: 'dom-2',
      name: 'Legacy Archive',
      description: null,
      snowItDomainFilter: null,
      updatedAt: '2026-12-30T10:00:00.000Z',
      canManage: false,
      canAssignApps: false,
      managers: [],
      memberCount: 0,
      teams: [],
      applications: [
        {
          id: 'app-2',
          sysId: 'ba-2',
          name: 'Archive Portal',
          itDomain: 'Corporate',
          businessCriticality: '4 - Low',
          operationalStatus: 'Operational',
          healthStatus: 'UNMONITORED',
          inDowntime: false,
          acknowledged: false,
          degraded: false,
          environmentCount: 1,
          environments: [],
          teamIds: [],
          snowDeepLink: null,
        },
      ],
      health: {
        status: 'UNMONITORED',
        total: 1,
        ok: 0,
        warning: 0,
        critical: 0,
        unmonitored: 1,
        degraded: 0,
        inDowntime: 0,
      },
    },
  ],
};

function renderPage(user: AuthUser) {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify(mockDomainsResponse), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <DomainsPage user={user} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DomainsPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders domains, hides unmonitored apps by default, and filters by search', async () => {
    const user = userEvent.setup();
    renderPage(makeUser({ globalRole: 'GLOBAL_READER' }));

    expect(await screen.findByText('Digital Commerce')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Digital Commerce' })).toHaveAttribute(
      'href',
      '/?domainId=dom-1',
    );
    expect(screen.getByRole('link', { name: /E-Commerce Storefront/ })).toHaveAttribute(
      'href',
      '/applications/app-1?domainId=dom-1',
    );
    expect(screen.getByText('Legacy Archive')).toBeInTheDocument();
    expect(screen.queryByText('Archive Portal')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Governance$/i })).not.toBeInTheDocument();

    // Toggle unmonitored visibility
    await user.click(screen.getByLabelText(/Show unmonitored/i));
    expect(await screen.findByText('Archive Portal')).toBeInTheDocument();

    // Search narrows visible domains
    await user.type(screen.getByRole('searchbox'), 'Archive');
    expect(screen.getByText('Legacy Archive')).toBeInTheDocument();
    expect(screen.queryByText('Digital Commerce')).not.toBeInTheDocument();
  });

  it('shows Governance link for GLOBAL_ADMIN and recomputes health for selected environment', async () => {
    const user = userEvent.setup();
    renderPage(makeUser({ globalRole: 'GLOBAL_ADMIN' }));

    expect(await screen.findByText('Digital Commerce')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Governance$/i })).toBeInTheDocument();

    // Filter to Production (where Storefront Prod is OK while Preprod is CRITICAL)
    expect(screen.getByRole('button', { name: /Critical 1/i })).toBeInTheDocument();
    const envFilterButton = screen
      .getAllByRole('button')
      .find((b) => /Environment/i.test(b.textContent ?? ''));
    expect(envFilterButton).toBeDefined();
    await user.click(envFilterButton!);
    await user.click(await screen.findByLabelText(/Production \(1\)/i));

    // Summary tiles recompute to OK 1 / Critical 0 for Production
    expect(screen.getByRole('button', { name: /OK 1/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Critical 0/i })).toBeInTheDocument();
  });
});
