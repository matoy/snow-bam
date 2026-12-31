import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../i18n';
import { DatabaseSettingsTab } from './DatabaseSettingsTab';

describe('DatabaseSettingsTab', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders snapshots table and displays dry-run preview before restore', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/v1/admin/db/snapshots')) {
        return new Response(
          JSON.stringify([
            {
              id: '11111111-1111-1111-1111-111111111111',
              label: 'Nightly Backup',
              trigger: 'scheduled',
              includeSecrets: false,
              sizeBytes: 2048,
              rowCounts: { users: 3 },
              createdByEmail: 'admin@example.com',
              createdAt: '2026-12-23T08:00:00.000Z',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/admin/db/offsite-snapshots')) {
        return new Response(
          JSON.stringify({
            configured: true,
            snapshots: [
              {
                name: 'snow-bam-scheduled-2026-12-30T10-00-00.json.gz',
                trigger: 'scheduled',
                sizeBytes: 4096,
                lastModified: '2026-12-30T10:00:00.000Z',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/preview')) {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            exportedAt: '2026-12-23T08:00:00.000Z',
            includeSecrets: false,
            checksumVerified: true,
            tables: [
              { table: 'cmdb_items', currentRows: 10, backupRows: 12, delta: 2 },
              { table: 'audit_logs', currentRows: 5, backupRows: 4, delta: -1 },
            ],
            warnings: [
              { code: 'cmdb_drop', message: 'server text' },
              { code: 'future_code', message: 'Unknown warning from the server' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onMessage = vi.fn();
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <DatabaseSettingsTab
          initialConfig={{
            enabled: true,
            intervalHours: 24,
            maxSnapshots: 7,
            includeSecrets: false,
          }}
          onMessage={onMessage}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Nightly Backup')).toBeInTheDocument();
    expect(screen.getByText('2.0 KB')).toBeInTheDocument();
    expect(
      await screen.findByText('snow-bam-scheduled-2026-12-30T10-00-00.json.gz'),
    ).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: /Restore/i })[0]!);
    await waitFor(() => {
      expect(screen.getByText('cmdb_items')).toBeInTheDocument();
    });
    expect(screen.getByText('+2')).toBeInTheDocument();
    expect(screen.getByText('CMDB items will drop from 10 to 12.')).toBeInTheDocument();
    expect(screen.getByText('Unknown warning from the server')).toBeInTheDocument();
    expect(screen.getByText(/Existing entries are never deleted/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Delete snapshot Nightly Backup' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/SHA-256 verified/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Cancel/i }));
    await user.click(screen.getByRole('button', { name: /^Save$/i }));
    await user.click(screen.getByRole('button', { name: /Create Snapshot Now/i }));
    expect(onMessage).toHaveBeenCalled();
  });
});
