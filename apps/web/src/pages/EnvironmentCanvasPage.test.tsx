import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import {
  DEFAULT_DIAGRAM_MONITORING_RULES,
  EnvironmentDiagramResponseSchema,
  type DiagramNode,
  type EnvironmentDiagramResponse,
} from '@snow-bam/shared';
import { EnvironmentCanvasPage } from './EnvironmentCanvasPage';
import { mockApi, renderPage, type ApiRequest, type ApiRoutes } from '../test/page';

vi.mock('html-to-image', () => ({
  toPng: vi.fn(() => Promise.resolve('data:image/png;base64,')),
  toSvg: vi.fn(() => Promise.resolve('data:image/svg+xml,')),
}));

const ENV = '30000000-0000-4000-8000-000000000001';
const APP = '40000000-0000-4000-8000-000000000001';
const DIAGRAM = `/api/v1/environments/${ENV}/diagram`;
const POOL_ID = '10000000-0000-4000-8000-000000000001';

beforeAll(() => {
  // React Flow measures its viewport and nodes; jsdom has no layout engine.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function node(nodeKey: string, patch: Partial<DiagramNode> = {}): DiagramNode {
  return {
    id: crypto.randomUUID(),
    nodeKey,
    source: 'cmdb',
    cmdbItemId: null,
    sysId: nodeKey,
    sysClassName: 'cmdb_ci_server',
    kind: 'server',
    label: nodeKey,
    subtitle: null,
    description: null,
    fqdn: null,
    ipAddress: null,
    category: null,
    manufacturer: null,
    operationalStatus: null,
    ownedBy: null,
    supportGroup: null,
    iconKey: 'server-generic',
    customIconKey: null,
    impact: 'critical',
    redundancyGroupId: null,
    positionX: 0,
    positionY: 0,
    parentNodeKey: null,
    isSharedOrNetwork: false,
    attributes: {},
    snowDeepLink: null,
    binding: { mode: 'auto', hostId: null, hostName: null, serviceIds: [], serviceNames: [] },
    health: {
      status: 'OK',
      hostId: null,
      hostName: null,
      hostStatus: null,
      output: null,
      inDowntime: false,
      acknowledged: false,
      matchedBy: 'none',
      services: [],
      lastSyncedAt: null,
      deepLink: null,
    },
    ...patch,
  };
}

function diagram(
  patch: Partial<EnvironmentDiagramResponse> & { nodes?: DiagramNode[] } = {},
): EnvironmentDiagramResponse {
  return EnvironmentDiagramResponseSchema.parse({
    environment: {
      id: ENV,
      sysId: 'env-sys',
      name: 'Payments PROD',
      businessAppId: APP,
      businessAppSysId: 'app-sys',
      businessAppName: 'Payments',
      snowDeepLink: 'https://snow.example.com/env',
      environmentType: null,
      ownedBy: null,
      ownedByEmail: null,
      supportGroup: null,
      lastCmdbSyncAt: null,
      lastCentreonSyncAt: null,
    },
    canEdit: true,
    requiresSafeguardForDowntime: false,
    manualDowntimeAllowed: true,
    hasLayoutSaved: true,
    nodes: [
      node('web1', { label: 'Web Frontend 1', redundancyGroupId: POOL_ID, positionX: 100 }),
      node('db', { label: 'Orders DB', positionY: 400 }),
    ],
    edges: [
      {
        id: crypto.randomUUID(),
        sourceNodeKey: 'web1',
        targetNodeKey: 'db',
        label: null,
        relationType: 'Depends on::Used by',
        source: 'cmdb',
      },
    ],
    suppressedEdges: [],
    annotations: [],
    redundancyGroups: [{ id: POOL_ID, name: 'Web pool', minHealthy: 1 }],
    health: {
      status: 'OK',
      inDowntime: false,
      acknowledged: false,
      degraded: false,
      counts: {
        total: 2,
        ok: 2,
        warning: 0,
        critical: 0,
        unknown: 0,
        unmonitored: 0,
        inDowntime: 0,
        acknowledged: 0,
        informational: 0,
      },
      groups: [
        {
          id: POOL_ID,
          name: 'Web pool',
          status: 'OK',
          degraded: false,
          healthyCount: 1,
          degradedCount: 0,
          downCount: 0,
          inDowntime: false,
          acknowledged: false,
          totalCriticalMembers: 1,
          minHealthy: 1,
        },
      ],
    },
    monitoring: { defaults: DEFAULT_DIAGRAM_MONITORING_RULES, overrides: {} },
    ...patch,
  });
}

function renderCanvas(routes: ApiRoutes = {}) {
  const requests = mockApi({
    [`GET ${DIAGRAM}`]: (request: ApiRequest) =>
      request.query.includes('previewReset=true') ? diagram({ nodes: [node('db')] }) : diagram(),
    'GET /api/v1/centreon/search': [],
    ...routes,
  });
  const user = userEvent.setup();
  renderPage(
    <Routes>
      <Route path="/environments/:envId" element={<EnvironmentCanvasPage />} />
    </Routes>,
    `/environments/${ENV}`,
  );
  return { user, requests };
}

const saveBody = (requests: ApiRequest[]) =>
  requests.filter((r) => r.route === `PUT ${DIAGRAM}`).at(-1)?.body as Record<string, unknown>;

const dialog = (name: string) => screen.getByRole('dialog', { name });

describe('EnvironmentCanvasPage', () => {
  it('loads the diagram with its nodes, pool summary and editing tools', async () => {
    renderCanvas();
    expect(await screen.findByRole('heading', { name: 'Payments PROD' })).toBeInTheDocument();
    expect(await screen.findByText('Web Frontend 1')).toBeInTheDocument();
    expect(screen.getByText('Orders DB')).toBeInTheDocument();
    expect(screen.getByText('1/1 OK (min 1)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Catalog' })).toHaveAttribute(
      'href',
      `/applications/${APP}`,
    );
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select' })).toHaveClass('bg-[var(--accent)]');
  });

  it('is read-only and starts in pan mode when the user cannot edit', async () => {
    renderCanvas({ [`GET ${DIAGRAM}`]: diagram({ canEdit: false }) });
    expect(await screen.findByText('Web Frontend 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Note' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pan' })).toHaveClass('bg-[var(--accent)]');
  });

  it('saves local edits such as new notes, zones and HA pools', async () => {
    const { user, requests } = renderCanvas({ [`PUT ${DIAGRAM}`]: diagram() });
    await screen.findByText('Web Frontend 1');

    await user.click(screen.getByRole('button', { name: 'Add Note' }));
    await user.click(screen.getByRole('button', { name: 'Add Zone' }));

    await user.click(screen.getByRole('button', { name: 'HA Pools' }));
    const pools = within(dialog('Manage HA Redundancy Pools'));
    await user.type(pools.getByRole('textbox', { name: 'Pool Name' }), 'DB pool');
    await user.click(pools.getByRole('button', { name: 'Add' }));
    expect(pools.getByText('DB pool')).toBeInTheDocument();
    await user.click(pools.getAllByRole('button', { name: 'Delete' })[0]!);
    expect(pools.queryByText('Web pool')).not.toBeInTheDocument();
    await user.click(pools.getByRole('button', { name: 'Close' }));

    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Diagram saved')).toBeInTheDocument();
    const body = saveBody(requests);
    expect((body.annotations as Array<{ kind: string }>).map((a) => a.kind).sort()).toEqual([
      'note',
      'zone',
    ]);
    expect((body.redundancyGroups as Array<{ name: string }>).map((g) => g.name)).toEqual([
      'DB pool',
    ]);
    expect(body.wasReset).toBe(false);
  });

  it('previews a reset locally and only persists it on save', async () => {
    const { user, requests } = renderCanvas({ [`PUT ${DIAGRAM}`]: diagram() });
    await screen.findByText('Web Frontend 1');

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    let reset = within(dialog('Reset environment diagram'));
    await user.click(reset.getByRole('button', { name: 'Reset Diagram' }));
    const banner = await screen.findByText('Unsaved local reset applied.');
    expect(screen.queryByText('Web Frontend 1')).not.toBeInTheDocument();
    expect(requests.at(-1)?.query).toContain('resetCentreonBindings=false');

    await user.click(
      within(banner.closest('[role=status]')!).getByRole('button', { name: 'Cancel' }),
    );
    expect(await screen.findByText('Web Frontend 1')).toBeInTheDocument();
    expect(screen.queryByText('Unsaved local reset applied.')).not.toBeInTheDocument();
    expect(requests.some((r) => r.route === `PUT ${DIAGRAM}`)).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    reset = within(dialog('Reset environment diagram'));
    await user.click(reset.getByRole('checkbox', { name: /Also reset Centreon/ }));
    await user.click(reset.getByRole('button', { name: 'Reset Diagram' }));
    const status = (await screen.findByText(/Centreon bindings will reset/)).closest(
      '[role=status]',
    )!;
    await user.click(within(status as HTMLElement).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(saveBody(requests)).toMatchObject({ wasReset: true, resetCentreonBindings: true }),
    );
    expect(await screen.findByText('Web Frontend 1')).toBeInTheDocument();
  });

  it('adds third-party CMDB items and external components through the server', async () => {
    const withExtra = (label: string) =>
      diagram({ nodes: [node('web1', { label: 'Web Frontend 1' }), node('x', { label })] });
    const { user, requests } = renderCanvas({
      'GET /api/v1/cmdb/search': [
        {
          sysId: 'ci-9',
          name: 'Shared LB',
          sysClassName: 'cmdb_ci_lb',
          category: 'Network',
          inferredIcon: 'server-generic',
        },
      ],
      [`POST ${DIAGRAM}/third-party-ci`]: withExtra('Shared LB'),
      [`POST ${DIAGRAM}/external`]: withExtra('Stripe API'),
    });
    await screen.findByText('Web Frontend 1');

    await user.click(screen.getByRole('button', { name: 'Add CMDB CI' }));
    const thirdParty = within(dialog('Add Third-Party CMDB CI'));
    await user.type(thirdParty.getByRole('searchbox'), 'lb');
    await user.click(await thirdParty.findByRole('button', { name: 'Add' }));
    expect(
      await screen.findByText('Shared LB', { selector: ':not(dialog *)' }),
    ).toBeInTheDocument();
    expect(requests.find((r) => r.route.endsWith('/third-party-ci'))?.body).toEqual({
      sysId: 'ci-9',
    });
    expect(requests.some((r) => r.route === 'GET /api/v1/cmdb/search' && r.query === '?q=lb')).toBe(
      true,
    );

    await user.click(screen.getByRole('button', { name: 'Add External' }));
    const external = within(dialog('Add External Component'));
    await user.type(external.getByLabelText('Name'), 'Stripe API');
    await user.type(external.getByLabelText('Subtitle / Role'), 'Payments SaaS');
    await user.click(external.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Stripe API')).toBeInTheDocument();
    expect(requests.find((r) => r.route.endsWith('/external'))?.body).toEqual({
      label: 'Stripe API',
      subtitle: 'Payments SaaS',
      customIconKey: 'external-system',
    });
  });

  it('stages monitoring rules and sends them with the next save', async () => {
    const { user, requests } = renderCanvas({ [`PUT ${DIAGRAM}`]: diagram() });
    await screen.findByText('Web Frontend 1');

    await user.click(screen.getByRole('button', { name: 'Monitoring rules' }));
    await user.click(screen.getByRole('button', { name: 'Apply to diagram' }));
    expect(screen.getByText('Save the diagram to keep and apply these rules.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(saveBody(requests)).toHaveProperty('monitoringOverrides'));
    await waitFor(() =>
      expect(
        screen.queryByText('Save the diagram to keep and apply these rules.'),
      ).not.toBeInTheDocument(),
    );
  });

  it('refreshes Centreon statuses and reports server errors', async () => {
    const { user } = renderCanvas({
      [`POST ${DIAGRAM}/refresh-centreon`]: diagram(),
      [`PUT ${DIAGRAM}`]: () => Response.json({ error: 'Layout is locked' }, { status: 409 }),
    });
    await screen.findByText('Web Frontend 1');

    await user.click(screen.getByRole('button', { name: 'Refresh Centreon Live' }));
    expect(await screen.findByText('Centreon statuses refreshed live')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Layout is locked')).toBeInTheDocument();
  });

  it('only lets manually added components be removed from the inspector', async () => {
    const web = node('web1', { label: 'Web Frontend 1' });
    const { user, requests } = renderCanvas({
      [`GET ${DIAGRAM}`]: diagram({
        nodes: [web, node('saas', { label: 'Stripe API', source: 'external' })],
      }),
      [`DELETE ${DIAGRAM}/nodes/saas`]: diagram({ nodes: [web] }),
    });
    // A plain click avoids d3-drag's pointer handling, which needs a real window view.
    fireEvent.click((await screen.findByText('Web Frontend 1')).closest('.react-flow__node')!);
    expect(await screen.findByRole('button', { name: 'Disable monitoring' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove from Diagram/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Stripe API').closest('.react-flow__node')!);
    await user.click(await screen.findByRole('button', { name: /Remove from Diagram/ }));
    await waitFor(() =>
      expect(requests.map((r) => r.route)).toContain(`DELETE ${DIAGRAM}/nodes/saas`),
    );
    await waitFor(() => expect(screen.queryByText('Stripe API')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Remove from Diagram/ })).not.toBeInTheDocument();
  });
});
