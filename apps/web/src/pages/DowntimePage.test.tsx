import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DowntimePreviewResponse, UpcomingChangeItem } from '@snow-bam/shared';
import type { EnvOption } from '../features/downtime/types';
import { mockApi, renderPage } from '../test/page';
import { DowntimePage } from './DowntimePage';

const ENV_ID = '30000000-0000-4000-8000-000000000001';

const environment: EnvOption = {
  id: ENV_ID,
  sysId: 'env',
  name: 'Shop Prod',
  environmentType: null,
  businessAppName: 'Shop',
  ownedBy: null,
  supportGroup: null,
};

const target = (nodeKey: string, hostId: number, defaultSelected: boolean) => ({
  nodeKey,
  label: nodeKey,
  source: 'cmdb' as const,
  kind: 'server',
  isSharedOrNetwork: !defaultSelected,
  defaultSelected,
  centreonTargetType: 'host' as const,
  hostId,
  hostName: `${nodeKey}-host`,
  services: [],
  deepLink: null,
});

const preview: DowntimePreviewResponse = {
  environmentId: ENV_ID,
  environmentName: 'Shop Prod',
  businessAppName: 'Shop',
  manualWindowAllowed: true,
  requireApprovedChg: false,
  targets: [target('web1', 1, true), target('web2', 2, true), target('switch', 3, false)],
  ownerCoordination: {
    requiresSafeguard: true,
    resolvedItOwnerName: 'Olivia Owner',
    resolvedItOwnerEmail: 'owner@example.com',
    resolvedFromLevel: 'business_app',
    resolvedFromField: 'owned_by',
    teamManagers: [],
    notificationsEnabled: true,
    willNotifyCount: 1,
    stakeholdersEnabled: false,
    stakeholdersEmails: [],
  },
};

const change: UpcomingChangeItem = {
  number: 'CHG1',
  sysId: 'chg1',
  shortDescription: 'Patch the switch',
  state: 'Scheduled',
  approval: 'approved',
  isApproved: true,
  startDate: '2030-01-01T10:00:00.000Z',
  endDate: '2030-01-01T12:00:00.000Z',
  cmdbCiSysId: 'switch',
  cmdbCiName: 'switch',
  cmdbCiClass: null,
  snowDeepLink: null,
  rejectionReason: null,
  resolution: {
    matchType: 'component',
    matchedEnvironmentIds: [ENV_ID],
    defaultEnvironmentId: ENV_ID,
    matchedNodeKey: 'switch',
  },
};

afterEach(() => vi.unstubAllGlobals());

async function openPage({
  chg = change,
  requireApprovedChg = false,
}: { chg?: UpcomingChangeItem; requireApprovedChg?: boolean } = {}) {
  const user = userEvent.setup();
  const requests = mockApi({
    'GET /api/v1/downtimes/environments': [environment],
    'GET /api/v1/downtimes/changes/upcoming': { changes: [], error: null, requireApprovedChg },
    'GET /api/v1/downtimes/history': [],
    [`GET /api/v1/downtimes/environments/${ENV_ID}/preview`]: preview,
    'GET /api/v1/downtimes/chg/CHG1': chg,
    'POST /api/v1/downtimes/execute': { appliedCount: 1, notificationStatus: 'sent' },
  });
  renderPage(<DowntimePage />);
  await screen.findByRole('option', { name: 'Shop — Shop Prod' });
  const lookUp = async () => {
    await user.type(screen.getByLabelText(/^CHG Number/i), 'CHG1');
    await user.click(screen.getByRole('button', { name: /Validate CHG/i }));
  };
  return { user, lookUp, sent: () => requests.find(({ route }) => route.startsWith('POST')) };
}

describe('DowntimePage', () => {
  it('targets only the component of the change and requires the owner confirmation', async () => {
    const { user, lookUp, sent } = await openPage();
    await lookUp();
    await user.click(await screen.findByRole('button', { name: /Apply Downtime.*\(1\)/i }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/Olivia Owner/)).toBeInTheDocument();
    const confirm = dialog.getByRole('button', { name: 'Confirm' });
    expect(confirm).toBeDisabled();
    expect(sent()).toBeUndefined();

    await user.click(dialog.getByRole('checkbox'));
    await user.click(confirm);
    await waitFor(() =>
      expect(sent()?.body).toMatchObject({
        environmentId: ENV_ID,
        mode: 'chg',
        chgNumber: 'CHG1',
        startTime: '2030-01-01T10:00:00.000Z',
        endTime: '2030-01-01T12:00:00.000Z',
        comment: 'Patch the switch',
        selectedNodeKeys: ['switch'],
        ownerCoordinationConfirmed: true,
      }),
    );
  });

  it('refuses a change that is not approved', async () => {
    const { lookUp } = await openPage({ chg: { ...change, isApproved: false } });
    await lookUp();
    expect(await screen.findByRole('button', { name: /Apply Downtime.*\(1\)/i })).toBeDisabled();
  });

  it('selects the default components, without shared ones, for a manual window', async () => {
    const { user } = await openPage();
    await user.click(screen.getByRole('button', { name: /Manual/i }));
    await user.selectOptions(screen.getByLabelText(/Target Environment/i), ENV_ID);
    expect(await screen.findByRole('button', { name: /Apply Downtime.*\(2\)/i })).toBeEnabled();
  });

  it('hides the manual mode when the policy requires an approved change', async () => {
    await openPage({ requireApprovedChg: true });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Manual/i })).not.toBeInTheDocument(),
    );
  });
});
