import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CentreonConfigSchema,
  ChangePolicyConfigSchema,
  DbSnapshotConfigSchema,
  NotificationConfigSchema,
  OidcConfigSchema,
  ServiceNowConfigSchema,
  UiBrandingConfigSchema,
} from '@snow-bam/shared';
import { ThemeProvider } from '../lib/theme';
import { mockApi, renderPage, type ApiRequest, type ApiRoutes } from '../test/page';
import { AdminSettingsPage } from './AdminSettingsPage';

afterEach(() => vi.unstubAllGlobals());

const secret = { hasValue: true, masked: 'abc•••••' };
const task = {
  enabled: true,
  running: false,
  lastRunAt: '2030-01-01T00:00:00Z',
  lastStatus: 'failed',
  lastError: 'Timeout while polling',
  nextRunAt: null,
};

const baseRoutes: ApiRoutes = {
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
      uptimeSeconds: 90_061,
    },
    connectorMode: 'mock',
    scheduler: {
      serviceNow: { ...task, intervalValue: 240, intervalUnit: 'minutes' },
      centreon: { ...task, running: true, intervalValue: 300, intervalUnit: 'seconds' },
      dbSnapshots: { ...task, intervalValue: 24, intervalUnit: 'hours' },
    },
  },
  'GET /api/v1/admin/sync/runs': [],
  'GET /api/v1/admin/sync/latest': { run: null },
  'GET /api/v1/admin/db/snapshots': [],
};

const putBody = (requests: ApiRequest[], path: string) =>
  requests.find(({ route }) => route === `PUT ${path}`)?.body as Record<string, unknown>;

async function openTab(name: RegExp, routes: ApiRoutes = {}) {
  const user = userEvent.setup();
  const requests = mockApi({ ...baseRoutes, ...routes });
  const view = renderPage(
    <ThemeProvider>
      <AdminSettingsPage />
    </ThemeProvider>,
  );
  await screen.findByText('v1.2.3');
  await user.click(screen.getByRole('button', { name }));
  return { user, requests, ...view };
}

describe('AdminSettingsPage — connector mode', () => {
  it('shows the build details and the state of each background job', async () => {
    mockApi(baseRoutes);
    renderPage(<AdminSettingsPage />);
    const version = await screen.findByRole('region', { name: 'Version & Build' });
    expect(version).toHaveTextContent('1d 1h 1m');
    expect(await screen.findByText('Running')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getAllByText('Timeout while polling')).toHaveLength(2);
  });

  it('switches to live mode and saves the auto-refresh schedule', async () => {
    const user = userEvent.setup();
    const requests = mockApi({
      ...baseRoutes,
      'PUT /api/v1/admin/settings/connector-mode': { ok: true },
      'PUT /api/v1/admin/settings/scheduler': { ok: true },
    });
    renderPage(<AdminSettingsPage />);
    await screen.findByText('v1.2.3');

    await user.click(screen.getAllByRole('radio')[1]!);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Connector mode updated');
    expect(putBody(requests, '/api/v1/admin/settings/connector-mode')).toEqual({ mode: 'live' });

    await user.click(screen.getByRole('checkbox', { name: 'ServiceNow CMDB Auto-Sync' }));
    fireEvent.change(screen.getByLabelText('Interval (minutes)'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Interval (seconds)'), { target: { value: '600' } });
    await user.click(screen.getByRole('button', { name: 'Save Schedule' }));
    await waitFor(() =>
      expect(putBody(requests, '/api/v1/admin/settings/scheduler')).toEqual({
        // Values below the minimum are clamped
        serviceNow: { autoSyncEnabled: false, catalogSyncIntervalMinutes: 5 },
        centreon: { autoSyncEnabled: true, pollingIntervalSeconds: 600 },
      }),
    );
  });

  it('reports a synchronization that is already running and lists past runs', async () => {
    const user = userEvent.setup();
    const run = {
      id: 'run-1',
      scope: 'full',
      status: 'running',
      itemCount: 0,
      detailsJson: { phase: 'servicenow_catalog', percent: 40, snowAppsDone: 2, snowAppsTotal: 5 },
      errorMessage: null,
      startedAt: '2030-01-01T00:00:00Z',
      finishedAt: null,
    };
    mockApi({
      ...baseRoutes,
      'GET /api/v1/admin/sync/runs': [
        { ...run, id: 'old', status: 'failed', scope: 'centreon', itemCount: 3, detailsJson: null },
        { ...run, id: 'done', status: 'succeeded', detailsJson: null, errorMessage: 'partial' },
      ],
      'POST /api/v1/admin/sync/catalog': { ok: true, runId: 'run-1', alreadyRunning: true },
      'GET /api/v1/admin/sync/runs/run-1': { run },
    });
    renderPage(<AdminSettingsPage />);
    const history = await screen.findByRole('region', { name: 'Recent Sync Runs' });
    expect(within(history).getByText('3 items')).toBeInTheDocument();
    expect(within(history).getByText('100%')).toBeInTheDocument();
    expect(within(history).getByText(/0\/0 apps .* \(partial\)/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Sync Catalog & Centreon Now/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already running');
    expect(await screen.findByText('Synchronization in progress...')).toBeInTheDocument();
  });

  it('shows why a synchronization could not start', async () => {
    const user = userEvent.setup();
    mockApi({
      ...baseRoutes,
      'POST /api/v1/admin/sync/catalog': () =>
        Response.json({ error: 'ServiceNow is not configured' }, { status: 400 }),
    });
    renderPage(<AdminSettingsPage />);
    await user.click(await screen.findByRole('button', { name: /Sync Catalog & Centreon Now/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ServiceNow is not configured');
    expect(screen.getByRole('button', { name: /Sync Catalog & Centreon Now/ })).toBeEnabled();
  });
});

describe('AdminSettingsPage — connectors', () => {
  it('switches ServiceNow to OAuth and saves the client credentials', async () => {
    const { user, requests, container } = await openTab(/^ServiceNow/, {
      'PUT /api/v1/admin/settings/servicenow': { ok: true },
    });
    await user.selectOptions(screen.getByLabelText('Auth Mode'), 'oauth2_client_credentials');
    expect(container.querySelector('[name="cfg_snow_secret"]')).toBeNull();
    await user.click(screen.getByLabelText('Instance URL'));
    await user.paste('https://acme.service-now.com');
    await user.click(screen.getByLabelText('Client ID'));
    await user.paste('client');
    await user.click(screen.getByLabelText('Client Secret (write-only)'));
    await user.paste('s3cret');
    await user.click(screen.getByLabelText('Custom IT Domain Field'));
    await user.paste('u_domain');
    await user.click(screen.getByLabelText('Custom Business Criticality Field'));
    await user.paste('u_crit');
    await user.click(screen.getByRole('checkbox', { name: /Verify TLS/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('ServiceNow settings saved');
    const body = putBody(requests, '/api/v1/admin/settings/servicenow');
    expect(body.config).toMatchObject({
      authMode: 'oauth2_client_credentials',
      instanceUrl: 'https://acme.service-now.com',
      clientId: 'client',
      verifyTls: false,
      fields: { itDomain: expect.stringContaining('u_domain') },
    });
    expect(body.secrets).toEqual({ password: '', clientSecret: 's3cret' });
  });

  it('keeps the ServiceNow form when saving fails', async () => {
    const { user } = await openTab(/^ServiceNow/, {
      'PUT /api/v1/admin/settings/servicenow': () =>
        Response.json({ error: 'Invalid instance URL' }, { status: 400 }),
    });
    await user.click(screen.getByLabelText('Instance URL'));
    await user.paste('nope');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid instance URL');
    expect(screen.getByLabelText('Instance URL')).toHaveValue('nope');
  });

  it('computes the effective Centreon API address and saves credentials', async () => {
    const { user, requests } = await openTab(/^Centreon/, {
      'PUT /api/v1/admin/settings/centreon': { ok: true },
      'POST /api/v1/admin/test/centreon': { ok: true, message: 'Connected to Centreon' },
    });
    await user.clear(screen.getByLabelText('Centreon Base URL'));
    await user.type(
      screen.getByLabelText('Centreon Base URL'),
      'https://mon.example.com/centreon/',
    );
    await user.clear(screen.getByLabelText('API Version'));
    await user.type(screen.getByLabelText('API Version'), 'v24');
    expect(screen.getByText('https://mon.example.com/centreon/api/v24')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('API v2 Auth Mode'), 'credentials');
    await user.type(screen.getByLabelText('Username'), 'centreon');
    await user.type(screen.getByLabelText('Password (write-only)'), 'pw');
    await user.click(screen.getByRole('checkbox', { name: /Suppress CRITICAL/ }));
    await user.type(screen.getByLabelText('Custom CA Certificate (PEM, optional)'), 'PEM');
    await user.type(screen.getByLabelText('Deep Link Template (optional)'), 'x');
    const concurrency = screen.getByRole('spinbutton', { name: /Parallel API pages/ });
    await user.clear(concurrency);
    await user.type(concurrency, '99');

    await user.click(screen.getByRole('button', { name: 'Test Connection' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Connected to Centreon');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByLabelText('Password (write-only)')).toHaveValue(''));
    const body = putBody(requests, '/api/v1/admin/settings/centreon');
    expect(body.config).toMatchObject({
      authMode: 'credentials',
      username: 'centreon',
      customCaCertPem: 'PEM',
      syncConcurrency: 16,
    });
    expect(body.secrets).toEqual({ password: 'pw', apiToken: '' });
  });

  it('blocks saving Centreon settings while the monitoring rules are incomplete', async () => {
    const { user } = await openTab(/^Centreon/);
    const network = screen.getByRole('group', { name: 'Network equipment' });
    await user.clear(within(network).getByRole('textbox', { name: 'Separator' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Check the CMDB class');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('saves the single sign-on settings and tests discovery', async () => {
    const { user, requests } = await openTab(/^Entra OIDC/, {
      'PUT /api/v1/admin/settings/oidc': { ok: true },
      'POST /api/v1/admin/test/oidc': () => Response.json({ error: 'Boom' }, { status: 500 }),
    });
    expect(screen.getByText('https://app/callback')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Enable Microsoft Entra/ }));
    await user.type(screen.getByLabelText('Entra Tenant ID'), 'tenant');
    await user.click(screen.getByLabelText('Client ID'));
    await user.paste('client');
    await user.click(screen.getByLabelText('Client Secret (write-only)'));
    await user.paste('secret');
    await user.click(screen.getByRole('checkbox', { name: /Keep break-glass/ }));
    await user.click(screen.getByRole('button', { name: 'Test Discovery' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Boom');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Client Secret (write-only)')).toHaveValue(''),
    );
    expect(putBody(requests, '/api/v1/admin/settings/oidc')).toMatchObject({
      config: { enabled: true, tenantId: 'tenant', clientId: 'client' },
      secrets: { clientSecret: 'secret' },
    });
  });
});

describe('AdminSettingsPage — notifications', () => {
  it('saves the change policy', async () => {
    const { user, requests } = await openTab(/^Notifications/, {
      'PUT /api/v1/admin/settings/change-policy': { ok: true },
    });
    await user.click(screen.getByRole('checkbox', { name: /Require approved CHG/ }));
    await user.click(screen.getByRole('checkbox', { name: /Always show App Owner/ }));
    await user.click(screen.getByRole('button', { name: 'Save Policy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Change policy saved');
    expect(putBody(requests, '/api/v1/admin/settings/change-policy')).toMatchObject({
      requireApprovedChg: !ChangePolicyConfigSchema.parse({}).requireApprovedChg,
      alwaysRequireSafeguard: !ChangePolicyConfigSchema.parse({}).alwaysRequireSafeguard,
    });
  });

  it('explains which owner field is used for the chosen lookup level', async () => {
    const { user } = await openTab(/^Notifications/);
    const level = screen.getByLabelText('ServiceNow IT Owner Lookup Level');
    const roleOf = (label: string) =>
      screen.getByText(label).closest('label')!.querySelector('span:last-child')!;
    await user.selectOptions(level, 'business_service_then_app');
    expect(roleOf('Business App Owner Field (ServiceNow)')).toHaveTextContent('Fallback');
    expect(roleOf('Business Service Owner Field (ServiceNow)')).toHaveTextContent('Primary');
    await user.selectOptions(level, 'business_app_then_service');
    expect(roleOf('Business App Owner Field (ServiceNow)')).toHaveTextContent('Primary');
    expect(roleOf('Business Service Owner Field (ServiceNow)')).toHaveTextContent('Fallback');
    await user.selectOptions(level, 'business_service');
    expect(roleOf('Business App Owner Field (ServiceNow)')).toHaveTextContent('Unused');
  });

  it('saves Graph and webhook channels, recipients and only valid extra addresses', async () => {
    const { user, requests } = await openTab(/^Notifications/, {
      'PUT /api/v1/admin/settings/notifications': { ok: true },
      'POST /api/v1/admin/test/notification': { ok: true, message: 'Test sent' },
    });
    await user.click(screen.getByRole('checkbox', { name: /Enable Change\/Downtime/ }));
    for (const name of [
      'ServiceNow IT Owner',
      'Team Managers',
      'Domain Managers',
      'Team Editors',
      /Business Service stakeholders/,
      /In-App Notifications/,
    ]) {
      await user.click(screen.getByRole('checkbox', { name }));
    }
    await user.type(screen.getByLabelText('Business Service Stakeholders Field'), '_x');
    await user.type(screen.getByLabelText(/^Business App Owner Field/), '_a');
    await user.type(screen.getByLabelText(/^Business Service Owner Field/), '_b');
    await user.click(screen.getByLabelText(/Extra static emails/));
    await user.paste('ops@example.com, not-an-email');

    await user.click(screen.getByRole('checkbox', { name: /SMTP Email/ }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Port' }), { target: { value: '25' } });
    await user.click(screen.getByLabelText('SMTP password'));
    await user.paste('smtp-pw');

    await user.click(screen.getByRole('checkbox', { name: /Microsoft Graph/ }));
    await user.click(screen.getByLabelText('Tenant ID'));
    await user.paste('tenant');
    await user.click(screen.getByLabelText('Client ID'));
    await user.paste('client');
    await user.click(screen.getByLabelText(/Sender UPN/));
    await user.paste('noreply@example.com');
    await user.click(screen.getByLabelText('Client Secret'));
    await user.paste('graph-secret');

    await user.click(screen.getByRole('checkbox', { name: /HTTP Webhook/ }));
    await user.click(screen.getByRole('textbox', { name: /HTTP Webhook/ }));
    await user.paste('https://hook');
    await user.selectOptions(screen.getByLabelText('Webhook format'), 'teams');

    await user.click(screen.getByRole('button', { name: 'Send Test' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Test sent');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByLabelText('SMTP password')).toHaveValue(''));

    const { config, secrets } = putBody(requests, '/api/v1/admin/settings/notifications');
    expect(config).toMatchObject({
      extraStaticRecipients: ['ops@example.com'],
      smtp: { enabled: true, port: 25 },
      graphApiM365: {
        enabled: true,
        tenantId: 'tenant',
        clientId: 'client',
        senderUpn: 'noreply@example.com',
      },
      webhook: { enabled: true, url: 'https://hook', format: 'teams' },
    });
    expect(secrets).toEqual({
      smtpPassword: 'smtp-pw',
      graphClientSecret: 'graph-secret',
      webhookToken: '',
    });
  });
});

describe('AdminSettingsPage — appearance and database', () => {
  it('applies a preset, rejects an oversized logo and resets to defaults', async () => {
    const { user, requests, container } = await openTab(/^Appearance/, {
      'PUT /api/v1/admin/settings/branding': (request: ApiRequest) => request.body,
    });
    const title = screen.getByLabelText('Application title');
    await user.clear(title);
    await user.type(title, 'ops');
    expect(screen.getByText('OP')).toBeInTheDocument();

    const presets = screen.getAllByRole('button').filter((b) => b.className.includes('text-left'));
    await user.click(presets[1]!);

    const file = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const big = new File([new Uint8Array(300 * 1024)], 'logo.png', { type: 'image/png' });
    await user.upload(file, big);
    expect(await screen.findByRole('alert')).toHaveTextContent('250 KB');
    fireEvent.change(file, {
      target: { files: [new File(['x'], 'logo.gif', { type: 'image/gif' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Unsupported image format');

    fireEvent.change(file, {
      target: { files: [new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' })] },
    });
    const remove = await screen.findByRole('button', { name: /Remove logo/ });
    await user.click(remove);
    expect(screen.queryByRole('button', { name: /Remove logo/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Save/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Appearance settings saved');
    expect(putBody(requests, '/api/v1/admin/settings/branding')).toMatchObject({
      appTitle: 'ops',
      logoDataUrl: '',
    });
    expect(putBody(requests, '/api/v1/admin/settings/branding').preset).not.toBe(
      UiBrandingConfigSchema.parse({}).preset,
    );

    await user.click(screen.getByRole('button', { name: /Reset defaults/ }));
    expect(screen.getByLabelText('Application title')).toHaveValue(
      UiBrandingConfigSchema.parse({}).appTitle,
    );
  });

  it('marks a custom color as a custom theme', async () => {
    const { user, requests, container } = await openTab(/^Appearance/, {
      'PUT /api/v1/admin/settings/branding': () =>
        Response.json({ error: 'Invalid color' }, { status: 400 }),
    });
    const colors = container.querySelectorAll<HTMLInputElement>('input[type="color"]');
    expect(colors).toHaveLength(4);
    colors.forEach((input) => fireEvent.change(input, { target: { value: '#123456' } }));
    await user.click(screen.getByRole('button', { name: /Save/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid color');
    expect(putBody(requests, '/api/v1/admin/settings/branding')).toMatchObject({
      preset: 'custom',
      primaryColor: '#123456',
      primaryHoverColor: '#123456',
      darkPrimaryColor: '#123456',
      darkPrimaryHoverColor: '#123456',
    });
  });

  it('saves the snapshot schedule and creates a labelled snapshot', async () => {
    const { user, requests } = await openTab(/^Database/, {
      'PUT /api/v1/admin/settings/db-snapshots': { ok: true },
      'POST /api/v1/admin/db/snapshots': { ok: true },
    });
    expect(screen.getByText('Last run: ', { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Enable automatic snapshots' }));
    fireEvent.change(screen.getByLabelText('Frequency (hours)'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Max snapshots kept'), { target: { value: '80' } });
    await user.click(screen.getAllByRole('checkbox', { name: 'Include encrypted secrets' })[1]!);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Snapshot schedule settings saved');
    expect(putBody(requests, '/api/v1/admin/settings/db-snapshots')).toMatchObject({
      intervalHours: 12,
      maxSnapshots: 50,
      includeSecrets: false,
    });

    await user.type(screen.getByLabelText('Optional snapshot label...'), ' before upgrade ');
    await user.click(screen.getByRole('button', { name: 'Create Snapshot Now' }));
    expect(await screen.findByText('Database snapshot created.', { selector: '[role=alert]' }));
    expect(requests.find((r) => r.route === 'POST /api/v1/admin/db/snapshots')?.body).toEqual({
      label: 'before upgrade',
      includeSecrets: false,
    });
    expect(screen.getByLabelText('Optional snapshot label...')).toHaveValue('');
  });
});
