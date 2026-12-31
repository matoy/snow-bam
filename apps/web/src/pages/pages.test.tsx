import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApplicationSummarySchema,
  CentreonConfigSchema,
  ChangePolicyConfigSchema,
  DbSnapshotConfigSchema,
  NotificationConfigSchema,
  OidcConfigSchema,
  ServiceNowConfigSchema,
  UiBrandingConfigSchema,
  type ApplicationSummary,
  type HealthStatus,
} from '@snow-bam/shared';
import type { GovernanceOverview } from '../features/governance/types';
import { ThemeProvider } from '../lib/theme';
import { ADMIN_USER, READER_USER, mockApi, renderPage } from '../test/page';
import { AdminSettingsPage } from './AdminSettingsPage';
import { CatalogPage } from './CatalogPage';
import { GovernancePage } from './GovernancePage';
import { LoginPage } from './LoginPage';

const DOMAIN_ID = '30000000-0000-4000-8000-000000000001';
const TEAM_ID = '30000000-0000-4000-8000-000000000002';
const APP_ID = '30000000-0000-4000-8000-000000000003';

afterEach(() => vi.unstubAllGlobals());

describe('LoginPage', () => {
  it('shows the server error, then signs in', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    let attempts = 0;
    mockApi({
      'GET /api/v1/branding': UiBrandingConfigSchema.parse({}),
      'GET /api/v1/auth/providers': { oidcEnabled: false, breakGlassLocalEnabled: true },
      'POST /api/v1/auth/login': () =>
        ++attempts === 1
          ? Response.json({ error: 'Invalid credentials' }, { status: 401 })
          : { user: ADMIN_USER },
    });
    const { container } = renderPage(
      <ThemeProvider>
        <LoginPage onSuccess={onSuccess} />
      </ThemeProvider>,
    );
    await user.type(screen.getByLabelText('Email'), 'admin@example.com');
    await user.type(screen.getByLabelText('Password'), 'secret');
    expect(container.querySelector('a[href="/api/v1/auth/oidc/login"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Sign In/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials');
    expect(onSuccess).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /Sign In/i }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(ADMIN_USER));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides the password form when only single sign-on is enabled', async () => {
    mockApi({
      'GET /api/v1/branding': UiBrandingConfigSchema.parse({}),
      'GET /api/v1/auth/providers': { oidcEnabled: true, breakGlassLocalEnabled: false },
    });
    const { container } = renderPage(
      <ThemeProvider>
        <LoginPage onSuccess={vi.fn()} />
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.queryByLabelText('Password')).not.toBeInTheDocument());
    expect(container.querySelector('a[href="/api/v1/auth/oidc/login"]')).toBeInTheDocument();
  });
});

describe('CatalogPage', () => {
  function application(
    name: string,
    environments: Array<{ usedFor: string; healthStatus: HealthStatus }>,
    healthStatus: HealthStatus,
  ): ApplicationSummary {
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
      healthStatus,
      inDowntime: false,
      acknowledged: false,
      degraded: false,
      environments: environments.map((env, index) => ({
        id: crypto.randomUUID(),
        sysId: `${name}-${index}`,
        name: `${name} ${env.usedFor}`,
        environmentType: null,
        operationalStatus: null,
        ownedBy: null,
        ownedByEmail: null,
        supportGroup: null,
        inDowntime: false,
        acknowledged: false,
        degraded: false,
        componentCount: 0,
        monitoredCount: 0,
        lastSyncedAt: null,
        snowDeepLink: null,
        ...env,
      })),
      assignedDomains: [],
      assignedTeams: [],
      canEdit: false,
      lastSyncedAt: null,
    });
  }

  const catalog = {
    applications: [
      application(
        'Shop',
        [
          { usedFor: 'Production', healthStatus: 'OK' },
          { usedFor: 'Test', healthStatus: 'CRITICAL' },
        ],
        'CRITICAL',
      ),
      application('ERP', [{ usedFor: 'Production', healthStatus: 'OK' }], 'OK'),
      application('Archive', [], 'UNMONITORED'),
    ],
    facets: {
      itDomains: [],
      businessCriticalities: [],
      operationalStatuses: [],
      managedByGroups: [],
      itApplicationOwners: [],
      usedForOptions: [
        { value: 'Production', count: 2 },
        { value: 'Test', count: 1 },
      ],
    },
  };

  it('hides unmonitored applications and recomputes health for the chosen environments', async () => {
    const user = userEvent.setup();
    mockApi({ 'GET /api/v1/applications': catalog });
    renderPage(<CatalogPage user={READER_USER} />);
    const shop = await screen.findByRole('link', { name: 'Shop' });
    expect(screen.queryByRole('link', { name: 'Archive' })).not.toBeInTheDocument();
    const card = within(shop.closest<HTMLElement>('.surface-card')!);
    expect(card.getAllByText('Critical').length).toBeGreaterThan(0);

    // Shop is critical only because of its test environment
    await user.click(screen.getByRole('button', { name: 'Environment' }));
    await user.click(screen.getByLabelText('Production (2)'));
    const filtered = screen.getByRole('link', { name: 'Shop' });
    expect(
      within(filtered.closest<HTMLElement>('.surface-card')!).queryByText('Critical'),
    ).not.toBeInTheDocument();
  });

  it('applies the status and scope found in the address', async () => {
    const requests = mockApi({ 'GET /api/v1/applications': catalog });
    renderPage(
      <CatalogPage user={READER_USER} />,
      `/?healthStatus=critical&healthStatus=bogus&domainId=${DOMAIN_ID}`,
    );
    expect(await screen.findByRole('link', { name: 'Shop' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'ERP' })).not.toBeInTheDocument();
    expect(requests[0]!.query).toContain(`domainId=${DOMAIN_ID}`);
  });
});

describe('GovernancePage', () => {
  const overview: GovernanceOverview = {
    domains: [
      {
        id: DOMAIN_ID,
        name: 'Digital',
        description: null,
        snowItDomainFilter: null,
        canManage: true,
        canAssignApps: true,
        members: [],
        appIds: [],
      },
    ],
    teams: [],
    users: [ADMIN_USER, READER_USER],
    applications: [],
  };
  const rowOf = (email: string) =>
    within(screen.getByRole('rowheader', { name: email }).closest('tr')!);

  it('asks for confirmation before deleting a user, and never offers it for oneself', async () => {
    const user = userEvent.setup();
    const requests = mockApi({
      'GET /api/v1/governance/overview': overview,
      [`DELETE /api/v1/governance/users/${READER_USER.id}`]: { ok: true },
    });
    const deleted = () => requests.some(({ route }) => route.startsWith('DELETE'));
    renderPage(<GovernancePage user={ADMIN_USER} />);
    await screen.findByRole('rowheader', { name: READER_USER.email });
    expect(rowOf(ADMIN_USER.email).queryByRole('button', { name: /delete/i })).toBeNull();

    await user.click(rowOf(READER_USER.email).getByRole('button', { name: /delete/i }));
    expect(deleted()).toBe(false);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /delete/i }));
    await waitFor(() => expect(deleted()).toBe(true));
  });

  it('shows the server error when a name is already used', async () => {
    const user = userEvent.setup();
    mockApi({
      'GET /api/v1/governance/overview': overview,
      'POST /api/v1/governance/domains': () =>
        Response.json({ error: 'A domain with this name already exists' }, { status: 409 }),
    });
    renderPage(<GovernancePage user={ADMIN_USER} />);
    await user.type(await screen.findByPlaceholderText('Create Domain'), 'Digital{Enter}');
    expect((await screen.findAllByText(/already exists/)).length).toBeGreaterThan(0);
  });

  it('invites a team member with the chosen role and unassigns an application', async () => {
    const user = userEvent.setup();
    const requests = mockApi({
      'GET /api/v1/governance/overview': {
        ...overview,
        applications: [{ id: APP_ID, sysId: 'shop', name: 'Shop', itDomain: null }],
        teams: [
          {
            id: TEAM_ID,
            domainId: DOMAIN_ID,
            name: 'Web',
            description: null,
            snowManagedByGroupFilter: null,
            canManageMembers: true,
            canAssignApps: true,
            members: [],
            appIds: [APP_ID],
          },
        ],
      } satisfies GovernanceOverview,
      [`POST /api/v1/governance/teams/${TEAM_ID}/members`]: { ok: true },
      [`DELETE /api/v1/governance/teams/${TEAM_ID}/apps/${APP_ID}`]: { ok: true },
    });
    const { container } = renderPage(<GovernancePage user={ADMIN_USER} />);
    await screen.findByText('Web', { selector: 'span' });
    const email = container.querySelector<HTMLInputElement>('[name="invite_team_member"]')!;
    const form = within(email.closest<HTMLElement>('.flex-wrap')!);
    expect(form.getByRole('button', { name: 'Add' })).toBeDisabled();
    await user.type(email, ' new@example.com ');
    await user.selectOptions(form.getByRole('combobox', { name: 'Member role' }), 'TEAM_EDITOR');
    await user.click(form.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(email).toHaveValue(''));
    expect(requests.find(({ route }) => route.startsWith('POST'))?.body).toEqual({
      email: 'new@example.com',
      role: 'TEAM_EDITOR',
    });

    await user.click(screen.getByRole('button', { name: /Shop$/ }));
    await waitFor(() => expect(requests.some((r) => r.route.startsWith('DELETE'))).toBe(true));
  });

  it('links a domain to a ServiceNow value and assigns its applications', async () => {
    const user = userEvent.setup();
    const requests = mockApi({
      'GET /api/v1/governance/overview': {
        ...overview,
        availableSnowItDomains: [{ value: 'Retail', appCount: 3 }],
      } satisfies GovernanceOverview,
      [`PATCH /api/v1/governance/domains/${DOMAIN_ID}`]: { ok: true },
    });
    renderPage(<GovernancePage user={ADMIN_USER} />);
    await user.click(await screen.findByRole('button', { name: /edit domain|rename/i }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();
    await user.selectOptions(dialog.getByRole('combobox'), 'Retail');
    await user.click(dialog.getByRole('checkbox'));
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(requests.find(({ route }) => route.startsWith('PATCH'))?.body).toMatchObject({
      name: 'Digital',
      snowItDomainFilter: 'Retail',
      autoAssignMatchingApps: true,
    });
  });

  it('hides domain creation and the user list from other users', async () => {
    mockApi({ 'GET /api/v1/governance/overview': overview });
    renderPage(<GovernancePage user={READER_USER} />);
    expect((await screen.findAllByText('Digital')).length).toBeGreaterThan(0);
    expect(screen.queryByPlaceholderText('Create Domain')).not.toBeInTheDocument();
    expect(screen.queryByRole('rowheader', { name: READER_USER.email })).not.toBeInTheDocument();
  });
});

describe('AdminSettingsPage', () => {
  const secret = { hasValue: true, masked: 'abc•••••' };
  const task = {
    enabled: false,
    running: false,
    lastRunAt: null,
    lastStatus: 'never',
    lastError: null,
    nextRunAt: null,
  };
  const routes = {
    'GET /api/v1/admin/settings': {
      connectorMode: 'mock',
      serviceNow: {
        config: ServiceNowConfigSchema.parse({ authMode: 'basic', username: 'svc' }),
        secrets: { password: secret, clientSecret: secret },
      },
      centreon: {
        config: CentreonConfigSchema.parse({}),
        secrets: { password: secret, apiToken: secret },
      },
      oidc: {
        config: OidcConfigSchema.parse({}),
        redirectUri: 'https://app/callback',
        secrets: { clientSecret: secret },
      },
      notifications: {
        config: NotificationConfigSchema.parse({}),
        secrets: { smtpPassword: secret, graphClientSecret: secret, webhookToken: secret },
      },
      changePolicy: ChangePolicyConfigSchema.parse({}),
      uiBranding: UiBrandingConfigSchema.parse({}),
      dbSnapshots: DbSnapshotConfigSchema.parse({}),
    },
    'GET /api/v1/admin/system': {
      buildInfo: {
        version: '1.2.3',
        gitSha: 'abc',
        buildDate: '2030-01-01T00:00:00Z',
        nodeVersion: 'v26',
        startedAt: '2030-01-01T00:00:00Z',
        uptimeSeconds: 90,
      },
      connectorMode: 'mock',
      scheduler: {
        serviceNow: { ...task, intervalValue: 240, intervalUnit: 'minutes' },
        centreon: { ...task, intervalValue: 300, intervalUnit: 'seconds' },
        dbSnapshots: { ...task, intervalValue: 24, intervalUnit: 'hours' },
      },
    },
    'GET /api/v1/admin/sync/runs': [],
    'GET /api/v1/admin/sync/latest': null,
    'PUT /api/v1/admin/settings/servicenow': { ok: true },
    'POST /api/v1/admin/test/servicenow': { ok: false, message: 'Host unreachable' },
  };

  it('shows only a masked secret, and forgets a typed one when leaving the tab', async () => {
    const user = userEvent.setup();
    const requests = mockApi(routes);
    const { container } = renderPage(<AdminSettingsPage />);
    expect(await screen.findByText('v1.2.3')).toBeInTheDocument();
    const field = () => container.querySelector<HTMLInputElement>('[name="cfg_snow_secret"]')!;

    await user.click(screen.getByRole('button', { name: /^ServiceNow/ }));
    expect(field()).toHaveValue('');
    expect(field().placeholder).toBe('abc•••••');
    await user.type(field(), 'new-secret');
    await user.click(screen.getByRole('button', { name: /^Centreon/ }));
    await user.click(screen.getByRole('button', { name: /^ServiceNow/ }));
    expect(field()).toHaveValue('');

    await user.type(field(), 'other-secret');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(field()).toHaveValue(''));
    expect(requests.find(({ route }) => route.startsWith('PUT'))?.body).toMatchObject({
      config: { username: 'svc' },
      secrets: { password: 'other-secret' },
    });
  });

  it('saves the notification channels', async () => {
    const user = userEvent.setup();
    const requests = mockApi({
      ...routes,
      'PUT /api/v1/admin/settings/notifications': { ok: true },
    });
    const { container } = renderPage(<AdminSettingsPage />);
    await screen.findByText('v1.2.3');
    await user.click(screen.getByRole('button', { name: /^Notifications/ }));
    expect(container.querySelector('[name="cfg_smtp_host"]')).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: /SMTP/ }));
    await user.type(container.querySelector('[name="cfg_smtp_host"]')!, 'smtp.example.com');
    await user.type(
      container.querySelector('[name="cfg_notif_extra_recipients"]')!,
      'a@example.com, b@example.com',
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(requests.some((r) => r.route.startsWith('PUT'))).toBe(true));
    const { config, secrets } = requests.find((r) => r.route.startsWith('PUT'))!.body as {
      config: unknown;
      secrets: unknown;
    };
    expect(config).toMatchObject({
      smtp: { enabled: true, host: 'smtp.example.com' },
      extraStaticRecipients: ['a@example.com', 'b@example.com'],
    });
    // Masked secrets are never sent back
    expect(JSON.stringify(secrets ?? {})).not.toContain('•');
  });

  it('lists who did what, including automatic actions', async () => {
    const user = userEvent.setup();
    const row = { createdAt: '2030-01-01T00:00:00Z', targetType: 'app', targetId: '42' };
    mockApi({
      ...routes,
      'GET /api/v1/admin/audit-logs': [
        { ...row, id: '1', action: 'diagram.save', actorEmail: 'a@example.com' },
        { ...row, id: '2', action: 'snapshot.create', actorEmail: null },
      ],
    });
    renderPage(<AdminSettingsPage />);
    await user.click(await screen.findByRole('button', { name: /Audit/ }));
    const manual = (await screen.findByRole('rowheader', { name: 'diagram.save' })).closest('tr')!;
    expect(manual).toHaveTextContent('a@example.com');
    expect(manual).toHaveTextContent('app (42)');
    const automatic = screen.getByRole('rowheader', { name: 'snapshot.create' }).closest('tr')!;
    expect(automatic).toHaveTextContent(/system/i);
  });

  it('reports a failed connection test', async () => {
    const user = userEvent.setup();
    mockApi(routes);
    renderPage(<AdminSettingsPage />);
    await screen.findByText('v1.2.3');
    await user.click(screen.getByRole('button', { name: /^ServiceNow/ }));
    await user.click(screen.getByRole('button', { name: /test/i }));
    expect((await screen.findAllByText('Host unreachable')).length).toBeGreaterThan(0);
  });
});
