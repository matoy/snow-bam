import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import '../../i18n';
import { CanvasToolbar } from './CanvasToolbar';

it('lets users apply each layout and reapply the same layout', async () => {
  const user = userEvent.setup();
  const onAutoLayout = vi.fn();
  const noop = () => {};
  render(
    <MemoryRouter>
      <CanvasToolbar
        envId="env"
        data={undefined}
        canEdit
        interactionMode="select"
        onInteractionModeChange={noop}
        isRefreshing={false}
        isSaving={false}
        isResetting={false}
        onRefreshLive={noop}
        onAutoLayout={onAutoLayout}
        onOpenThirdParty={noop}
        onOpenExternal={noop}
        onAddNote={noop}
        onAddZone={noop}
        onOpenResetModal={noop}
        onSave={noop}
        onExportImage={noop}
      />
    </MemoryRouter>,
  );

  const layout = screen.getByRole('combobox', { name: 'Auto Layout' });
  expect(screen.queryByRole('button', { name: 'HA Pools' })).not.toBeInTheDocument();
  await user.selectOptions(layout, 'Dependency hierarchy');
  await user.selectOptions(layout, 'Compact grid');
  await user.selectOptions(layout, 'Lanes by role');
  await user.selectOptions(layout, 'Lanes by role');
  expect(onAutoLayout.mock.calls).toEqual([['dependencies'], ['grid'], ['roles'], ['roles']]);
});
