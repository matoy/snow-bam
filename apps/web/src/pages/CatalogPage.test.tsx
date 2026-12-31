import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApplicationSummarySchema, type ApplicationSummary } from '@snow-bam/shared';
import { CatalogPage } from './CatalogPage';
import { ADMIN_USER, READER_USER, mockApi, renderPage } from '../test/page';

const DOMAIN_ID = '50000000-0000-4000-8000-000000000001';
const TEAM_ID = '50000000-0000-4000-8000-000000000002';

function application(name: string, overrides: Partial<ApplicationSummary> = {}) {
  return ApplicationSummarySchema.parse({
    id: crypto.randomUUID(),
    sysId: name,
    name,
    description: null,
    itDomain: null,
    businessCriticality: null,
    operationalStatus: null,
    ownedBy: null,
    ownedByEmail: null,
    supportGroup: null,
    snowDeepLink: null,
    healthStatus: 'OK',
    inDowntime: false,
    acknowledged: false,
    degraded: false,
    environments: [],
    assignedDomains: [],
    assignedTeams: [],
    canEdit: false,
    lastSyncedAt: null,
    ...overrides,
  });
}

const catalog = {
  applications: [
    application('Shop', { healthStatus: 'CRITICAL', inDowntime: true }),
    application('ERP', { healthStatus: 'WARNING', acknowledged: true }),
    application('Wiki'),
    application('Archive', { healthStatus: 'UNMONITORED' }),
  ],
  facets: {
    itDomains: ['Retail'],
    businessCriticalities: ['1 - most critical'],
    operationalStatuses: ['Operational'],
    managedByGroups: ['Web Ops'],
    itApplicationOwners: ['Alice'],
    usedForOptions: [],
    itDomainFieldLabel: 'IT Domain',
    businessCriticalityFieldLabel: 'Criticality',
  },
};

const shown = () =>
  ['Shop', 'ERP', 'Wiki', 'Archive'].filter((name) => screen.queryByRole('link', { name }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CatalogPage filters', () => {
  it('sends the chosen facets and search to the server, and removes them one by one', async () => {
    const user = userEvent.setup();
    const requests = mockApi({ 'GET /api/v1/applications': catalog });
    const lastQuery = () =>
      new URLSearchParams(
        requests.filter((r) => r.route === 'GET /api/v1/applications').at(-1)!.query,
      );
    renderPage(<CatalogPage user={READER_USER} />);
    await screen.findByRole('link', { name: 'Shop' });
    const reset = screen.getByRole('button', { name: 'Reset Filters' });
    expect(reset).toBeDisabled();

    const pick = async (filter: string, option: string) => {
      await user.click(screen.getByRole('button', { name: filter }));
      await user.click(
        within(screen.getByRole('listbox', { name: filter })).getByLabelText(option),
      );
      await user.keyboard('{Escape}');
    };
    await pick('Domain', 'Retail');
    await pick('Criticality', '1 - most critical');
    await pick('Operational Status', 'Operational');
    await pick('Managed By Group', 'Web Ops');
    await pick('IT Application Owner', 'Alice');
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), ' shop ');

    await waitFor(() => expect(lastQuery().get('search')).toBe('shop'));
    expect(Object.fromEntries(lastQuery())).toMatchObject({
      itDomain: 'Retail',
      businessCriticality: '1 - most critical',
      operationalStatus: 'Operational',
      managedByGroup: 'Web Ops',
      itApplicationOwner: 'Alice',
    });

    await user.click(screen.getByRole('button', { name: 'Domain: Retail' }));
    await user.click(screen.getByRole('button', { name: '1 - most critical' }));
    await user.click(screen.getByRole('button', { name: 'Operational Status: Operational' }));
    await user.click(screen.getByRole('button', { name: 'Managed By: Web Ops' }));
    await waitFor(() =>
      expect([...lastQuery().keys()].sort()).toEqual(['itApplicationOwner', 'search']),
    );

    await user.click(screen.getByRole('button', { name: 'IT Application Owner' }));
    await user.click(
      within(screen.getByRole('listbox', { name: 'IT Application Owner' })).getByRole('button', {
        name: 'Reset Filters',
      }),
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: 'IT App Owner: Alice' })).toBeNull();

    await user.click(reset);
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveValue('');
    expect(reset).toBeDisabled();
  });

  it('narrows the list by downtime and acknowledgement', async () => {
    const user = userEvent.setup();
    mockApi({ 'GET /api/v1/applications': catalog });
    renderPage(<CatalogPage user={READER_USER} />);
    await screen.findByRole('link', { name: 'Shop' });
    expect(shown()).toEqual(['Shop', 'ERP', 'Wiki']);
    expect(screen.getByText('3 / 4')).toBeInTheDocument();

    const downtime = within(screen.getByRole('group', { name: /Downtime/ }));
    await user.click(downtime.getByRole('button', { name: 'Only' }));
    expect(shown()).toEqual(['Shop']);
    await user.click(screen.getByRole('button', { name: 'Downtime: Only' }));
    expect(shown()).toEqual(['Shop', 'ERP', 'Wiki']);

    const ack = within(screen.getByRole('group', { name: /Ack/ }));
    await user.click(ack.getByRole('button', { name: 'Hide' }));
    expect(shown()).toEqual(['Shop', 'Wiki']);
    await user.click(screen.getByRole('button', { name: 'Ack: Hide' }));
    expect(shown()).toEqual(['Shop', 'ERP', 'Wiki']);
  });

  it('offers to reveal unmonitored applications when nothing else matches', async () => {
    const user = userEvent.setup();
    mockApi({
      'GET /api/v1/applications': { ...catalog, applications: [catalog.applications[3]] },
    });
    renderPage(<CatalogPage user={READER_USER} />);
    expect(
      await screen.findByText(/1 unmonitored application\(s\) are hidden/),
    ).toBeInTheDocument();
    const reveal = screen.getAllByRole('button', { name: 'Show unmonitored (1)' });
    await user.click(reveal[reveal.length - 1]!);
    expect(await screen.findByRole('link', { name: 'Archive' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Show unmonitored (1)' })).toBeChecked();
  });

  it('shows the empty state when nothing matches', async () => {
    mockApi({ 'GET /api/v1/applications': { ...catalog, applications: [] } });
    renderPage(<CatalogPage user={READER_USER} />);
    expect(
      await screen.findByText('No applications match your filters or RBAC scope.'),
    ).toBeInTheDocument();
  });

  it('lets the user drop the domain and team scope taken from the address', async () => {
    const user = userEvent.setup();
    const requests = mockApi({ 'GET /api/v1/applications': catalog });
    renderPage(
      <CatalogPage user={READER_USER} />,
      `/?domainId=${DOMAIN_ID}&teamId=${TEAM_ID}&healthStatus=unmonitored`,
    );
    expect(await screen.findByRole('link', { name: 'Archive' })).toBeInTheDocument();
    expect(shown()).toEqual(['Archive']);
    expect(screen.getByRole('checkbox', { name: 'Show unmonitored (1)' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: `Teams: ${TEAM_ID.slice(0, 8)}` }));
    await waitFor(() => expect(requests.at(-1)!.query).toBe(`?domainId=${DOMAIN_ID}`));
    await user.click(screen.getByRole('button', { name: `Domain: ${DOMAIN_ID.slice(0, 8)}` }));
    await waitFor(() => expect(requests.at(-1)!.query).toBe(''));
    expect(shown()).toEqual(['Archive']);

    await user.click(screen.getByRole('button', { name: 'Unmonitored' }));
    expect(shown()).toEqual(['Shop', 'ERP', 'Wiki']);
  });
});

describe('CatalogPage sync', () => {
  it('only offers the catalog sync to administrators and reports a failure', async () => {
    const user = userEvent.setup();
    mockApi({
      'GET /api/v1/applications': catalog,
      'POST /api/v1/admin/sync/catalog': () =>
        Response.json({ error: 'A sync is already running' }, { status: 409 }),
    });
    const { unmount } = renderPage(<CatalogPage user={READER_USER} />);
    await screen.findByRole('link', { name: 'Shop' });
    expect(screen.queryByRole('button', { name: 'Sync Catalog' })).toBeNull();
    unmount();

    renderPage(<CatalogPage user={ADMIN_USER} />);
    await user.click(await screen.findByRole('button', { name: 'Sync Catalog' }));
    expect(await screen.findByText('A sync is already running')).toBeInTheDocument();
  });
});
