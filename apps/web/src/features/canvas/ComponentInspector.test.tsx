import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DiagramNodeSchema } from '@snow-bam/shared';
import { expect, it, vi } from 'vitest';
import '../../i18n';
import { ComponentInspector } from './ComponentInspector';
import type { CentreonHostSearchResult } from './types';

const check = { serviceId: 7, name: 'Vserver-/Common/example_vs', status: 'OK' };
const hosts = ['f5-a', 'f5-b'].map((hostName, index) => ({
  hostId: index + 1,
  hostName,
  hostAlias: null,
  hostStatus: 'OK',
  services: [check],
}));
const node = DiagramNodeSchema.parse({
  id: '030d2130-4b9e-4e8d-b8ea-a94c8010655c',
  nodeKey: 'lb-service',
  source: 'cmdb',
  sysClassName: 'cmdb_ci_lb_service',
  kind: 'load_balancer',
  label: 'example_vs',
  cmdbItemId: null,
  sysId: null,
  subtitle: null,
  description: null,
  fqdn: null,
  ipAddress: null,
  category: null,
  manufacturer: null,
  operationalStatus: null,
  ownedBy: null,
  supportGroup: null,
  iconKey: 'f5-bigip',
  customIconKey: null,
  impact: 'critical',
  redundancyGroupId: null,
  positionX: 0,
  positionY: 0,
  parentNodeKey: null,
  isSharedOrNetwork: true,
  attributes: {},
  snowDeepLink: null,
  binding: { mode: 'services', hostId: null, hostName: null },
  health: {
    status: 'UNKNOWN',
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
});

it('retains identically numbered checks across hosts and can restore automatic matching', async () => {
  const user = userEvent.setup();
  const apply = vi.fn();
  const noop = () => {};
  function Harness() {
    const [host, setHost] = useState<CentreonHostSearchResult | null>(null);
    return (
      <ComponentInspector
        selectedNode={node}
        canEdit
        onClose={noop}
        onUpdateNode={noop}
        centreonSearch=""
        onCentreonSearchChange={noop}
        centreonResults={hosts}
        bindingHost={host}
        onSelectBindingHost={setHost}
        bindingServiceIds={[]}
        onBindingServiceIdsChange={noop}
        onApplyBinding={apply}
        onRemoveNode={noop}
      />
    );
  }
  render(<Harness />);
  expect(screen.queryByLabelText('HA Redundancy Pool')).not.toBeInTheDocument();
  for (const host of hosts) {
    await user.click(screen.getByRole('button', { name: new RegExp(host.hostName) }));
    await user.click(screen.getByRole('checkbox', { name: check.name }));
  }
  await user.click(screen.getByRole('button', { name: 'Save selected checks' }));
  expect(apply).toHaveBeenLastCalledWith(
    expect.objectContaining({
      mode: 'services',
      checkTargets: [
        { hostId: 1, hostName: 'f5-a', serviceId: 7, name: check.name },
        { hostId: 2, hostName: 'f5-b', serviceId: 7, name: check.name },
      ],
    }),
  );
  await user.click(screen.getByRole('button', { name: 'Restore automatic matching' }));
  expect(apply).toHaveBeenLastCalledWith(
    expect.objectContaining({ mode: 'auto', checkTargets: [] }),
  );
});
