import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MultiSelectFilter } from './MultiSelectFilter';

describe('MultiSelectFilter', () => {
  const options = [
    { value: 'digital', label: 'Digital' },
    { value: 'finance', label: 'Finance' },
    { value: 'retail', label: 'Retail' },
  ];

  it('opens dropdown, toggles selection, and closes on Escape', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <MultiSelectFilter label="Domain" options={options} selected={[]} onChange={onChange} />,
    );

    await user.click(screen.getByRole('button', { name: 'Domain' }));
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Digital'));
    expect(onChange).toHaveBeenCalledWith(['digital']);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('summarizes multiple selected items and supports clear button', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <MultiSelectFilter
        label="Domain"
        options={options}
        selected={['digital', 'finance']}
        onChange={onChange}
        clearLabel="Clear all"
      />,
    );

    expect(screen.getByRole('button', { name: 'Domain' })).toHaveTextContent('Domain (2)');
    await user.click(screen.getByRole('button', { name: 'Domain' }));
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });
});
