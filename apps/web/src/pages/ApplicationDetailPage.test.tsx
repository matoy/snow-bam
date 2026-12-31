import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import type { ApplicationDetail } from '@snow-bam/shared';
import { ApplicationDetailPage } from './ApplicationDetailPage';
import { mockApi, renderPage } from '../test/page';

const APP_ID = 'app-1';

function detail(overrides: Partial<ApplicationDetail> = {}): ApplicationDetail {
  return {
    id: APP_ID,
    sysId: 'snow-app-1',
    name: 'Payments',
    description: 'Card payment platform',
    itDomain: 'Finance',
    businessCriticality: '1 - most critical',
    operationalStatus: null,
    ownedBy: 'Alice',
    ownedByEmail: null,
    supportGroup: 'Payments L2',
    snowDeepLink: 'https://snow.example.com/app-1',
    healthStatus: 'ok',
    inDowntime: false,
    acknowledged: false,
    degraded: false,
    environments: [
      {
        id: 'env-prod',
        sysId: 'env-prod',
        name: 'Payments PROD',
        environmentType: null,
        operationalStatus: null,
        ownedBy: null,
        ownedByEmail: null,
        supportGroup: null,
        healthStatus: 'critical',
        inDowntime: false,
        acknowledged: false,
        degraded: false,
        componentCount: 12,
        monitoredCount: 10,
        lastSyncedAt: null,
        snowDeepLink: 'https://snow.example.com/env-prod',
      },
    ],
    assignedDomains: [],
    assignedTeams: [],
    dataInterfaces: [
      {
        sysId: 'di-1',
        name: 'Orders feed',
        direction: 'inbound',
        counterpartAppSysId: 'shop',
        counterpartAppName: 'Shop',
        description: 'Nightly order export',
        snowDeepLink: 'https://snow.example.com/di-1',
      },
      {
        sysId: 'di-2',
        name: 'Ledger push',
        direction: 'outbound',
        counterpartAppSysId: null,
        counterpartAppName: null,
        description: null,
        snowDeepLink: null,
      },
    ],
    attributes: {},
    ...overrides,
  } as ApplicationDetail;
}

function renderDetail(initialPath = `/applications/${APP_ID}`) {
  return renderPage(
    <Routes>
      <Route path="/applications/:id" element={<ApplicationDetailPage />} />
    </Routes>,
    initialPath,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ApplicationDetailPage', () => {
  it('shows the application header and drill-down links for each environment', async () => {
    mockApi({ [`GET /api/v1/applications/${APP_ID}`]: detail() });
    renderDetail();

    expect(await screen.findByRole('heading', { name: 'Payments' })).toBeInTheDocument();
    expect(screen.getByText('Card payment platform')).toBeInTheDocument();
    expect(screen.getByText('Finance')).toBeInTheDocument();
    expect(screen.getByText('Payments L2')).toBeInTheDocument();
    const snowLinks = screen.getAllByRole('link', { name: /Open in ServiceNow/ });
    expect(snowLinks.map((a) => a.getAttribute('href'))).toEqual([
      'https://snow.example.com/app-1',
      'https://snow.example.com/env-prod',
    ]);
    expect(screen.queryByRole('link', { name: 'Back to Catalog' })).not.toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Payments PROD' })).toBeInTheDocument();
    expect(screen.getByText('12 components')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Architecture Diagram' })).toHaveAttribute(
      'href',
      '/environments/env-prod',
    );
    expect(screen.getByTitle('Schedule Downtime')).toHaveAttribute(
      'href',
      '/downtime?envId=env-prod',
    );
  });

  it('propagates domainId scope to environment diagram and downtime links', async () => {
    mockApi({ [`GET /api/v1/applications/${APP_ID}`]: detail() });
    renderDetail(`/applications/${APP_ID}?domainId=dom-1`);

    expect(await screen.findByRole('heading', { name: 'Payments' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Architecture Diagram' })).toHaveAttribute(
      'href',
      '/environments/env-prod?domainId=dom-1',
    );
    expect(screen.getByTitle('Schedule Downtime')).toHaveAttribute(
      'href',
      '/downtime?envId=env-prod&domainId=dom-1',
    );
  });

  it('keeps data interfaces hidden until the user reveals them', async () => {
    const user = userEvent.setup();
    mockApi({ [`GET /api/v1/applications/${APP_ID}`]: detail() });
    renderDetail();

    await screen.findByText('Data Interfaces (2)');
    expect(screen.queryByRole('region', { name: 'Data Interfaces' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show Data Interfaces' }));
    const table = screen.getByRole('region', { name: 'Data Interfaces' });
    const [, inbound, outbound] = within(table).getAllByRole('row');
    expect(inbound).toHaveTextContent('Orders feed');
    expect(inbound).toHaveTextContent('Inbound');
    expect(inbound).toHaveTextContent('Shop');
    expect(within(inbound!).getByRole('link', { name: 'ServiceNow' })).toBeInTheDocument();
    expect(outbound).toHaveTextContent('Outbound');
    expect(within(outbound!).queryByRole('link')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Hide Data Interfaces' }));
    expect(screen.queryByRole('region', { name: 'Data Interfaces' })).not.toBeInTheDocument();
  });

  it('triggers a CMDB sync and reloads the application', async () => {
    const user = userEvent.setup();
    let loads = 0;
    const requests = mockApi({
      [`GET /api/v1/applications/${APP_ID}`]: () => {
        loads += 1;
        return detail({ name: loads > 1 ? 'Payments v2' : 'Payments' });
      },
      [`POST /api/v1/applications/${APP_ID}/sync`]: { ok: true },
    });
    renderDetail();

    await user.click(await screen.findByRole('button', { name: 'Sync CMDB' }));
    expect(await screen.findByRole('heading', { name: 'Payments v2' })).toBeInTheDocument();
    expect(requests.map((r) => r.route)).toContain(`POST /api/v1/applications/${APP_ID}/sync`);
  });

  it('reports a missing or forbidden application', async () => {
    mockApi({});
    renderDetail();
    await waitFor(() =>
      expect(screen.getByText('Application not found or access denied.')).toBeInTheDocument(),
    );
  });
});
