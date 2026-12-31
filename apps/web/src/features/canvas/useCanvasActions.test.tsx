import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ToastProvider';
import { mockApi } from '../../test/page';
import { useCanvasActions } from './useCanvasActions';

const BASE = '/api/v1/environments/env-1/diagram';

afterEach(() => vi.unstubAllGlobals());

function setup(routes: Record<string, unknown>) {
  const requests = mockApi(routes);
  const client = new QueryClient();
  client.setQueryData(['diagram', 'env-1'], 'before');
  const params = {
    envId: 'env-1',
    diagramSysId: 'env',
    flowWrapperRef: { current: null },
    localModels: [],
    rfNodes: [],
    rfEdges: [],
    suppressedCmdbEdges: [],
    suppressedCmdbPoolSysIds: [],
    annotations: [],
    groups: [],
    extLabel: 'Partner',
    extSubtitle: '',
    extIcon: 'external-system' as const,
    pendingReset: true,
    pendingResetBindings: false,
    onAfterSave: vi.fn(),
    onAfterPreviewReset: vi.fn(),
    onAfterAddThirdParty: vi.fn(),
    onAfterAddExternal: vi.fn(),
    onAfterRemoveNode: vi.fn(),
  };
  const { result } = renderHook(() => useCanvasActions(params), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    ),
  });
  return { requests, params, result, shown: () => client.getQueryData(['diagram', 'env-1']) };
}

describe('canvas server actions', () => {
  it('shows the diagram returned by the server after a save', async () => {
    const { requests, params, result, shown } = setup({ [`PUT ${BASE}`]: 'saved' });
    result.current.saveMutation.mutate();
    await waitFor(() => expect(params.onAfterSave).toHaveBeenCalledOnce());
    expect(shown()).toBe('saved');
    expect(requests[0]!.body).toMatchObject({ wasReset: true, resetCentreonBindings: false });
  });

  it('keeps the unsaved work and shows the reason when a save fails', async () => {
    const { params, result, shown } = setup({
      [`PUT ${BASE}`]: () => Response.json({ error: 'Not allowed' }, { status: 403 }),
    });
    result.current.saveMutation.mutate();
    expect(await screen.findByText('Not allowed')).toBeInTheDocument();
    expect(params.onAfterSave).not.toHaveBeenCalled();
    expect(shown()).toBe('before');
  });

  it('previews a reset without replacing the saved diagram', async () => {
    const { requests, params, result, shown } = setup({ [`GET ${BASE}`]: 'fresh' });
    result.current.previewResetMutation.mutate(true);
    await waitFor(() => expect(params.onAfterPreviewReset).toHaveBeenCalledWith('fresh', true));
    expect(requests[0]!.query).toBe('?previewReset=true&resetCentreonBindings=true');
    expect(shown()).toBe('before');
  });

  it('escapes component keys in addresses', async () => {
    const { params, result, shown } = setup({ [`DELETE ${BASE}/nodes/ext%2F1`]: 'removed' });
    result.current.removeNodeMutation.mutate('ext/1');
    await waitFor(() => expect(params.onAfterRemoveNode).toHaveBeenCalledOnce());
    expect(shown()).toBe('removed');
  });
});
