import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DEFAULT_DIAGRAM_MONITORING_RULES } from '@snow-bam/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import '../../i18n';
import { apiFetch } from '../../lib/api';
import { DiagramMonitoringDialog } from './DiagramMonitoringDialog';

vi.mock('../../lib/api', () => ({ apiFetch: vi.fn() }));

it('previews a local cloud rule without saving it and can restore global inheritance', async () => {
  const user = userEvent.setup();
  const stage = vi.fn();
  vi.mocked(apiFetch).mockResolvedValue([
    {
      nodeKey: 'rule',
      label: 'gateway:rule',
      mode: 'auto',
      status: 'OK',
      lbMatch: { profile: 'cloud' },
      target: 'gateway',
      poolName: null,
    },
  ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DiagramMonitoringDialog
        envId="env"
        rules={DEFAULT_DIAGRAM_MONITORING_RULES}
        overrides={{}}
        onStage={stage}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  const cloud = within(screen.getByRole('group', { name: 'Cloud resource' }));
  const inherit = cloud.getByRole('checkbox', { name: 'Inherit global setting' });
  const separator = cloud.getByRole('textbox', { name: 'Separator' });
  expect(separator).toBeDisabled();
  await user.click(inherit);
  await user.clear(separator);
  await user.type(separator, ':');
  await user.click(screen.getByRole('button', { name: 'Preview matches' }));
  expect(await screen.findByText('Cloud resource → gateway')).toBeInTheDocument();
  expect(apiFetch).toHaveBeenCalledWith('/api/v1/environments/env/diagram/monitoring/preview', {
    method: 'POST',
    body: JSON.stringify({ cloud: { ...DEFAULT_DIAGRAM_MONITORING_RULES.cloud, separator: ':' } }),
  });
  expect(stage).not.toHaveBeenCalled();
  await user.click(inherit);
  expect(separator).toBeDisabled();
  expect(separator).toHaveValue('/');
  expect(screen.queryByText('Cloud resource → gateway')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Apply to diagram' }));
  expect(stage).toHaveBeenCalledWith(
    expect.not.objectContaining({
      cloud: expect.anything(),
    }),
  );
});
