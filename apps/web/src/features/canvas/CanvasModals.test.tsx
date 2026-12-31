import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '../../i18n';
import { CanvasModals } from './CanvasModals';
import { buildDiagramSavePayload } from './buildFlowElements';

function ResetModalHarness({
  onConfirmReset,
  onCloseResetModal,
}: {
  onConfirmReset: (includeBindings: boolean) => void;
  onCloseResetModal: () => void;
}) {
  const [includeBindings, setIncludeBindings] = useState(false);
  return (
    <CanvasModals
      thirdPartyOpen={false}
      onCloseThirdParty={() => {}}
      thirdPartyQuery=""
      onThirdPartyQueryChange={() => {}}
      ciResults={[]}
      onAddThirdParty={() => {}}
      externalOpen={false}
      onCloseExternal={() => {}}
      extLabel=""
      onExtLabelChange={() => {}}
      extSubtitle=""
      onExtSubtitleChange={() => {}}
      extIcon="external-system"
      onExtIconChange={() => {}}
      onSubmitExternal={() => {}}
      resetModalOpen={true}
      onCloseResetModal={onCloseResetModal}
      resetIncludeBindings={includeBindings}
      onResetIncludeBindingsChange={setIncludeBindings}
      isResetting={false}
      onConfirmReset={() => onConfirmReset(includeBindings)}
    />
  );
}

describe('CanvasModals reset confirmation', () => {
  it('lists reset scope items, defaults Centreon checkbox to unchecked, and fires confirm/cancel', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(<ResetModalHarness onConfirmReset={onConfirm} onCloseResetModal={onClose} />);

    expect(screen.getByText(/Reset environment diagram/i)).toBeInTheDocument();
    expect(screen.getByText(/Custom positions/i)).toBeInTheDocument();
    expect(screen.getByText(/third-party CMDB CIs/i)).toBeInTheDocument();
    expect(screen.getByText(/Manual links/i)).toBeInTheDocument();
    expect(screen.getByText(/Notes, zones/i)).toBeInTheDocument();

    const checkbox = screen.getByRole('checkbox', {
      name: /Also reset Centreon monitoring bindings/i,
    });
    expect(checkbox).not.toBeChecked();

    await user.click(checkbox);
    expect(checkbox).toBeChecked();

    await user.click(screen.getByRole('button', { name: /Reset Diagram/i }));
    expect(onConfirm).toHaveBeenCalledWith(true);

    await user.click(screen.getByRole('button', { name: /Cancel/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('buildDiagramSavePayload', () => {
  it('propagates wasReset and resetCentreonBindings flags accurately', () => {
    const defaultPayload = buildDiagramSavePayload({
      localModels: [],
      rfNodes: [],
      rfEdges: [],
      suppressedCmdbEdges: [],
      annotations: [],
      groups: [],
    });
    expect(defaultPayload.wasReset).toBe(false);
    expect(defaultPayload.resetCentreonBindings).toBe(false);
    expect(defaultPayload.suppressedCmdbPoolSysIds).toEqual([]);

    const suppressedPayload = buildDiagramSavePayload({
      localModels: [],
      rfNodes: [],
      rfEdges: [],
      suppressedCmdbEdges: [],
      suppressedCmdbPoolSysIds: ['lb-pool-1'],
      annotations: [],
      groups: [],
    });
    expect(suppressedPayload.suppressedCmdbPoolSysIds).toEqual(['lb-pool-1']);

    const resetPayload = buildDiagramSavePayload({
      localModels: [],
      rfNodes: [],
      rfEdges: [],
      suppressedCmdbEdges: [],
      suppressedCmdbPoolSysIds: ['lb-pool-1'],
      annotations: [],
      groups: [],
      wasReset: true,
      resetCentreonBindings: true,
    });
    expect(resetPayload.wasReset).toBe(true);
    expect(resetPayload.resetCentreonBindings).toBe(true);
    expect(resetPayload.suppressedCmdbPoolSysIds).toEqual([]);
  });
});
