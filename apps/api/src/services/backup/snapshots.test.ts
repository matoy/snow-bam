import { describe, expect, it, vi } from 'vitest';

const executeMock = vi.fn();

vi.mock('../../db/client.js', () => ({
  getDb: () => ({ execute: executeMock }),
}));

const { pruneOldSnapshots } = await import('./snapshots.js');

describe('pruneOldSnapshots per-trigger retention', () => {
  it('scopes deletion by trigger and clamps keep count between 1 and 50', async () => {
    executeMock.mockResolvedValue(undefined);

    await pruneOldSnapshots('manual', 7);
    expect(executeMock).toHaveBeenCalledTimes(1);
    const queryObj = executeMock.mock.calls[0]?.[0] as { queryChunks: Array<unknown> };
    const flatText = JSON.stringify(queryObj);
    expect(flatText).toContain('WHERE trigger =');
    expect(flatText).toContain('"manual"');
    expect(flatText).toContain('7');

    executeMock.mockClear();
    await pruneOldSnapshots('scheduled', 999);
    const clampedText = JSON.stringify(executeMock.mock.calls[0]?.[0]);
    expect(clampedText).toContain('"scheduled"');
    expect(clampedText).toContain('50');
  });
});
