import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { GovernancePage } from './GovernancePage';
import { ADMIN_USER, READER_USER, mockApi, renderPage, type ApiRoutes } from '../test/page';
import type { GovernanceOverview } from '../features/governance/types';

const DOMAIN_ID = '40000000-0000-4000-8000-000000000001';
const TEAM_ID = '40000000-0000-4000-8000-000000000002';
const SHOP_ID = '40000000-0000-4000-8000-000000000003';
const BLOG_ID = '40000000-0000-4000-8000-000000000004';
const DISABLED_ID = '40000000-0000-4000-8000-000000000005';
const API = '/api/v1/governance';

const overview: GovernanceOverview = {
  domains: [
    {
      id: DOMAIN_ID,
      name: 'Digital',
      description: 'Online channels',
      snowItDomainFilter: 'Retail',
      canManage: true,
      canAssignApps: true,
      members: [
        {
          userId: READER_USER.id,
          email: READER_USER.email,
          displayName: 'Reader',
          status: 'INVITED',
          role: 'DOMAIN_VIEWER',
        },
      ],
      appIds: [SHOP_ID],
    },
  ],
  teams: [
    {
      id: TEAM_ID,
      domainId: DOMAIN_ID,
      name: 'Web',
      description: 'Web squad',
      snowManagedByGroupFilter: null,
      snowManagedByGroupFilters: ['Web Ops'],
      canManageMembers: true,
      canAssignApps: true,
      members: [
        {
          userId: READER_USER.id,
          email: READER_USER.email,
          displayName: 'Reader',
          status: 'ACTIVE',
          role: 'TEAM_VIEWER',
        },
      ],
      appIds: [],
    },
  ],
  users: [
    { ...ADMIN_USER, domainIds: [], teamIds: [] },
    { ...READER_USER, domainIds: [DOMAIN_ID], teamIds: [TEAM_ID] },
    {
      id: DISABLED_ID,
      email: 'gone@example.com',
      displayName: 'Gone',
      status: 'DISABLED',
      globalRole: null,
      isLocalAccount: false,
    },
  ],
  directoryUsers: [
    {
      id: '40000000-0000-4000-8000-000000000006',
      email: 'dev@example.com',
      displayName: 'Dev',
      status: 'ACTIVE',
    },
    { id: READER_USER.id, email: READER_USER.email, displayName: 'Reader', status: 'ACTIVE' },
  ],
  applications: [
    { id: SHOP_ID, sysId: 'shop', name: 'Shop', itDomain: 'Retail' },
    { id: BLOG_ID, sysId: 'blog', name: 'Blog', itDomain: null },
  ],
  availableSnowItDomains: [{ value: 'Retail', appCount: 2 }],
  availableSnowManagedByGroups: [
    { value: 'Web Ops', appCount: 1 },
    { value: 'Data Ops', appCount: 4 },
  ],
};

function setup(extra: ApiRoutes = {}) {
  const requests = mockApi({ [`GET ${API}/overview`]: overview, ...extra });
  const sent = (route: string) => requests.find((r) => r.route === route);
  renderPage(
    <Routes>
      <Route path="/governance" element={<GovernancePage user={ADMIN_USER} />} />
      <Route path="/" element={<p>Home page</p>} />
    </Routes>,
    '/governance',
  );
  return { user: userEvent.setup(), requests, sent };
}

const dialog = (name: string) => within(screen.getByRole('dialog', { name }));
const banner = async (role: 'status' | 'alert', text: RegExp) =>
  (await screen.findAllByText(text))
    .map((el) => el.parentElement!)
    .find((el) => el.getAttribute('role') === role)!;
const userRow = (email: string) =>
  within(screen.getByRole('rowheader', { name: email }).closest('tr')!);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GovernancePage domains', () => {
  it('creates a domain, assigns and unassigns applications', async () => {
    const { user, sent } = setup({
      [`POST ${API}/domains`]: { ok: true },
      [`POST ${API}/domains/${DOMAIN_ID}/apps`]: { ok: true },
      [`DELETE ${API}/domains/${DOMAIN_ID}/apps/${SHOP_ID}`]: { ok: true },
    });
    expect(await screen.findByText('Online channels')).toBeInTheDocument();

    const create = screen.getByRole('textbox', { name: 'Create Domain' });
    await user.type(create, 'Stores{Enter}');
    await waitFor(() => expect(sent(`POST ${API}/domains`)?.body).toEqual({ name: 'Stores' }));
    await waitFor(() => expect(create).toHaveValue(''));

    await user.click(screen.getByRole('textbox', { name: '+ Assign Application' }));
    const listbox = within(screen.getByRole('listbox'));
    expect(listbox.queryByRole('option', { name: /Shop/ })).toBeNull();
    await user.click(listbox.getByRole('option', { name: /Blog/ }));
    await waitFor(() =>
      expect(sent(`POST ${API}/domains/${DOMAIN_ID}/apps`)?.body).toEqual({ appItemId: BLOG_ID }),
    );

    await user.click(screen.getByRole('button', { name: 'Unassign Shop' }));
    await waitFor(() =>
      expect(sent(`DELETE ${API}/domains/${DOMAIN_ID}/apps/${SHOP_ID}`)).toBeDefined(),
    );
  });

  it('reports how many applications the ServiceNow filter assigned, then deletes the domain', async () => {
    const { user, sent } = setup({
      [`PATCH ${API}/domains/${DOMAIN_ID}`]: { ok: true, autoAssignedCount: 2 },
      [`DELETE ${API}/domains/${DOMAIN_ID}`]: { ok: true },
    });
    await user.click(await screen.findByRole('button', { name: 'Edit Domain Digital' }));
    const edit = dialog('Edit Domain');
    await user.clear(edit.getByLabelText('Name'));
    await user.type(edit.getByLabelText('Name'), 'Digital Retail');
    await user.clear(edit.getByLabelText('Description'));
    await user.click(edit.getByRole('checkbox'));
    await user.click(edit.getByRole('button', { name: 'Save' }));

    const info = await banner('status', /2 new Business Application/);
    expect(info).toHaveTextContent('2 new Business Application(s) assigned');
    expect(sent(`PATCH ${API}/domains/${DOMAIN_ID}`)?.body).toEqual({
      name: 'Digital Retail',
      description: null,
      snowItDomainFilter: 'Retail',
      autoAssignMatchingApps: true,
    });
    await user.click(within(info).getByRole('button', { name: 'Close' }));
    expect(info).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete Domain Digital' }));
    await user.click(dialog('Delete Domain').getByRole('button', { name: 'Cancel' }));
    expect(sent(`DELETE ${API}/domains/${DOMAIN_ID}`)).toBeUndefined();
    await user.click(screen.getByRole('button', { name: 'Delete Domain Digital' }));
    await user.click(dialog('Delete Domain').getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(sent(`DELETE ${API}/domains/${DOMAIN_ID}`)).toBeDefined());
  });

  it('adds a domain manager picked from the directory and removes a member', async () => {
    const { user, sent } = setup({
      [`POST ${API}/domains/${DOMAIN_ID}/members`]: { ok: true },
      [`DELETE ${API}/domains/${DOMAIN_ID}/members/${READER_USER.id}`]: { ok: true },
    });
    const section = within(
      (await screen.findByRole('heading', { name: 'Digital' })).closest('section')!,
    );
    expect(section.getByText('INVITED')).toBeInTheDocument();
    const add = section.getByRole('button', { name: 'Add / Invite Member' });
    expect(add).toBeDisabled();

    const pickers = section.getAllByRole('combobox', { name: 'Select user or type email...' });
    await user.type(pickers[0]!, 'dev');
    await user.click(await screen.findByRole('option', { name: /dev@example\.com/ }));
    await user.selectOptions(section.getAllByRole('combobox', { name: 'Member role' })[0]!, [
      'DOMAIN_MANAGER',
    ]);
    await user.click(add);
    await waitFor(() =>
      expect(sent(`POST ${API}/domains/${DOMAIN_ID}/members`)?.body).toEqual({
        email: 'dev@example.com',
        role: 'DOMAIN_MANAGER',
      }),
    );

    await user.click(section.getAllByRole('button', { name: `Remove ${READER_USER.email}` })[0]!);
    await waitFor(() =>
      expect(sent(`DELETE ${API}/domains/${DOMAIN_ID}/members/${READER_USER.id}`)).toBeDefined(),
    );
  });

  it('shows a failed mutation in a dismissible alert', async () => {
    const { user } = setup({
      [`DELETE ${API}/domains/${DOMAIN_ID}/apps/${SHOP_ID}`]: () =>
        Response.json({ error: 'Application is locked' }, { status: 409 }),
    });
    await user.click(await screen.findByRole('button', { name: 'Unassign Shop' }));
    const alert = await banner('alert', /Application is locked/);
    expect(alert).toHaveTextContent('Application is locked');
    await user.click(within(alert).getByRole('button', { name: 'Close' }));
    expect(alert).not.toBeInTheDocument();
  });
});

describe('GovernancePage teams', () => {
  it('creates, edits, syncs and deletes teams', async () => {
    const { user, sent } = setup({
      [`POST ${API}/domains/${DOMAIN_ID}/teams`]: { ok: true },
      [`PATCH ${API}/teams/${TEAM_ID}`]: { ok: true, autoAssignedCount: 4 },
      [`POST ${API}/teams/${TEAM_ID}/sync-apps-from-filter`]: { matchedCount: 3, addedCount: 1 },
      [`DELETE ${API}/teams/${TEAM_ID}`]: { ok: true },
    });
    expect(await screen.findByText('Web squad')).toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'Create Team' }), 'Mobile');
    await user.click(screen.getByRole('button', { name: 'Create Team' }));
    await waitFor(() =>
      expect(sent(`POST ${API}/domains/${DOMAIN_ID}/teams`)?.body).toEqual({ name: 'Mobile' }),
    );

    await user.click(
      screen.getByRole('button', { name: 'Sync matching Business Apps from Managed By Group Web' }),
    );
    expect(await banner('status', /1 new Business Application/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit Team Web' }));
    const edit = dialog('Edit Team');
    expect(edit.getByText('(1 selected)')).toBeInTheDocument();
    await user.type(edit.getByRole('searchbox'), 'data');
    expect(edit.queryByText('Web Ops', { selector: 'label span' })).toBeNull();
    await user.click(edit.getByRole('checkbox', { name: /Data Ops/ }));
    await user.clear(edit.getByRole('searchbox'));
    await user.click(edit.getByRole('button', { name: 'Remove Web Ops' }));
    expect(edit.getByText('(1 selected)')).toBeInTheDocument();
    await user.click(edit.getByRole('checkbox', { name: /Auto-assign/ }));
    await user.click(edit.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(sent(`PATCH ${API}/teams/${TEAM_ID}`)?.body).toMatchObject({
        name: 'Web',
        snowManagedByGroupFilters: ['Data Ops'],
        autoAssignMatchingApps: true,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit Team' })).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Delete Team Web' }));
    await user.click(dialog('Delete Team').getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(sent(`DELETE ${API}/teams/${TEAM_ID}`)).toBeDefined());
  });

  it('assigns an application to a team and removes a team member', async () => {
    const { user, sent } = setup({
      [`POST ${API}/teams/${TEAM_ID}/apps`]: { ok: true },
      [`DELETE ${API}/teams/${TEAM_ID}/members/${READER_USER.id}`]: { ok: true },
    });
    await user.type(await screen.findByRole('textbox', { name: '+ App' }), 'blo');
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Blog/ }));
    await waitFor(() =>
      expect(sent(`POST ${API}/teams/${TEAM_ID}/apps`)?.body).toEqual({ appItemId: BLOG_ID }),
    );

    const removeButtons = screen.getAllByRole('button', { name: `Remove ${READER_USER.email}` });
    await user.click(removeButtons[removeButtons.length - 1]!);
    await waitFor(() =>
      expect(sent(`DELETE ${API}/teams/${TEAM_ID}/members/${READER_USER.id}`)).toBeDefined(),
    );
  });
});

describe('GovernancePage users', () => {
  it('filters the user list and resets the filters', async () => {
    const { user } = setup();
    const region = within(await screen.findByRole('region', { name: 'Global Roles & Users' }));
    await screen.findByRole('rowheader', { name: 'gone@example.com' });
    expect(screen.getByText('3 / 3')).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'DISABLED');
    expect(region.getAllByRole('rowheader').map((h) => h.textContent)).toEqual([
      'gone@example.com',
    ]);
    await user.click(screen.getByRole('button', { name: 'Reset Filters' }));

    const roleFilters = screen.getAllByRole('combobox', { name: 'Global Role' });
    await user.selectOptions(roleFilters[roleFilters.length - 1]!, 'NONE');
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    await user.selectOptions(roleFilters[roleFilters.length - 1]!, 'GLOBAL_ADMIN');
    expect(region.getByRole('rowheader', { name: ADMIN_USER.email })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset Filters' }));

    await user.selectOptions(screen.getByRole('combobox', { name: 'Teams' }), TEAM_ID);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Domains' }), DOMAIN_ID);
    expect(region.getAllByRole('rowheader').map((h) => h.textContent)).toEqual([READER_USER.email]);
    await user.type(screen.getByRole('searchbox', { name: /Filter users/ }), 'nobody');
    expect(screen.getByText('0 / 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset Filters' }));
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
  });

  it('changes roles, disables, reactivates and deletes accounts', async () => {
    const { user, sent, requests } = setup({
      [`PUT ${API}/users/${READER_USER.id}/global-role`]: { ok: true },
      [`PATCH ${API}/users/${READER_USER.id}/status`]: { ok: true, status: 'DISABLED' },
      [`PATCH ${API}/users/${DISABLED_ID}/status`]: { ok: true, status: 'ACTIVE' },
      [`DELETE ${API}/users/${DISABLED_ID}`]: { ok: true },
    });
    await screen.findByRole('rowheader', { name: READER_USER.email });
    expect(userRow(ADMIN_USER.email).queryByRole('button', { name: 'Disable' })).toBeNull();
    expect(
      userRow('gone@example.com').getByRole('combobox', { name: 'Global Role gone@example.com' }),
    ).toBeDisabled();

    await user.selectOptions(
      screen.getByRole('combobox', { name: `Global Role ${READER_USER.email}` }),
      '',
    );
    await waitFor(() =>
      expect(sent(`PUT ${API}/users/${READER_USER.id}/global-role`)?.body).toEqual({
        globalRole: null,
      }),
    );

    await user.click(userRow(READER_USER.email).getByRole('button', { name: 'Disable' }));
    const confirm = dialog('Disable User Account');
    expect(confirm.getByText(new RegExp(READER_USER.email))).toBeInTheDocument();
    await user.click(confirm.getByRole('button', { name: 'Disable' }));
    await waitFor(() =>
      expect(sent(`PATCH ${API}/users/${READER_USER.id}/status`)?.body).toEqual({
        status: 'DISABLED',
      }),
    );

    await user.click(userRow('gone@example.com').getByRole('button', { name: 'Reactivate' }));
    await waitFor(() =>
      expect(sent(`PATCH ${API}/users/${DISABLED_ID}/status`)?.body).toEqual({ status: 'ACTIVE' }),
    );
    expect(screen.queryByRole('dialog', { name: 'Disable User Account' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Delete user gone@example.com' }));
    await user.click(dialog('Delete User Account').getByRole('button', { name: 'Cancel' }));
    expect(requests.some((r) => r.route.startsWith('DELETE'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Delete user gone@example.com' }));
    await user.click(dialog('Delete User Account').getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(sent(`DELETE ${API}/users/${DISABLED_ID}`)).toBeDefined());
  });

  it('invites a user with a global role', async () => {
    const { user, sent } = setup({ [`POST ${API}/users/invite`]: { ok: true } });
    const section = within(
      (await screen.findByRole('heading', { name: 'Global Roles & Users' })).closest('section')!,
    );
    await user.type(
      section.getByRole('combobox', { name: 'Select user or type email...' }),
      'new@example.com',
    );
    await user.selectOptions(section.getAllByRole('combobox', { name: 'Global Role' })[0]!, [
      'GLOBAL_EDITOR',
    ]);
    await user.click(section.getByRole('button', { name: 'Add / Invite Member' }));
    await waitFor(() =>
      expect(sent(`POST ${API}/users/invite`)?.body).toEqual({
        email: 'new@example.com',
        globalRole: 'GLOBAL_EDITOR',
      }),
    );
  });

  it('impersonates another user and goes back to the home page', async () => {
    const { user, sent } = setup({
      'POST /api/v1/auth/impersonate': { user: READER_USER },
    });
    await screen.findByRole('rowheader', { name: READER_USER.email });
    expect(userRow('gone@example.com').queryByRole('button', { name: 'Impersonate' })).toBeNull();
    await user.click(userRow(READER_USER.email).getByRole('button', { name: 'Impersonate' }));
    expect(await screen.findByText('Home page')).toBeInTheDocument();
    expect(sent('POST /api/v1/auth/impersonate')?.body).toEqual({ userId: READER_USER.id });
  });
});
