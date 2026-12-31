import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../i18n';
import { SyncProgressPanel } from './SyncProgressPanel';

describe('SyncProgressPanel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders completed sync counters and warnings', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          run: {
            id: 'run-1',
            scope: 'full',
            status: 'succeeded',
            itemCount: 42,
            errorMessage: null,
            startedAt: '2026-12-23T09:00:00.000Z',
            finishedAt: '2026-12-23T09:00:12.000Z',
            detailsJson: {
              phase: 'completed',
              percent: 100,
              snowAppsDone: 3,
              snowAppsTotal: 3,
              snowItemsUpserted: 20,
              snowRelationsUpserted: 15,
              centreonHostsDone: 10,
              centreonHostsTotal: 10,
              centreonServicesCount: 45,
              warnings: ['Minor retry'],
              durationMs: 12000,
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onCompleted = vi.fn();

    render(
      <QueryClientProvider client={qc}>
        <SyncProgressPanel showWhenIdle onCompleted={onCompleted} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/Minor retry/i)).toBeInTheDocument();
    expect(screen.getByText(/100%/i)).toBeInTheDocument();
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });
});
