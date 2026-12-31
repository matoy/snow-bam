import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from './ToastProvider';
import { useToast } from '../lib/toast-context';

function ToastTrigger() {
  const { showToast } = useToast();
  return (
    <button type="button" onClick={() => showToast('success', 'Saved cleanly', 3000)}>
      Trigger Toast
    </button>
  );
}

describe('ToastProvider', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows and dismisses toast via close button', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Trigger Toast' }));
    expect(screen.getByText('Saved cleanly')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Saved cleanly')).not.toBeInTheDocument();
  });

  it('auto-dismisses toast after durationMs', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    act(() => {
      screen.getByRole('button', { name: 'Trigger Toast' }).click();
    });
    expect(screen.getByText('Saved cleanly')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3100);
    });
    expect(screen.queryByText('Saved cleanly')).not.toBeInTheDocument();
  });
});
