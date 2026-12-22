import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ModalDialog } from './ModalDialog';

describe('ModalDialog', () => {
  it('opens native dialog when open=true and renders title and content', () => {
    const onClose = vi.fn();
    render(
      <ModalDialog open title="Test Modal" onClose={onClose}>
        <p>Modal content</p>
      </ModalDialog>,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('open');
    expect(screen.getByText('Test Modal')).toBeInTheDocument();
    expect(screen.getByText('Modal content')).toBeInTheDocument();
  });

  it('calls onClose when clicking the translated close button', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <ModalDialog open title="Closeable Modal" onClose={onClose}>
        <p>Hello</p>
      </ModalDialog>,
    );
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
