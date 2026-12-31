import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TriStateFilter } from './TriStateFilter';

describe('TriStateFilter', () => {
  it('marks active option with aria-pressed and notifies onChange', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <TriStateFilter
        label="Downtime"
        value="only"
        count={3}
        onChange={onChange}
        labels={{ all: 'All', only: 'Only', exclude: 'Hide' }}
      />,
    );

    expect(screen.getByRole('group', { name: 'Downtime' })).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Only' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByRole('button', { name: 'Hide' }));
    expect(onChange).toHaveBeenCalledWith('exclude');
  });
});
