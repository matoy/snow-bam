import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '../i18n';
import { UserEmailPicker } from './UserEmailPicker';

function ControlledPicker() {
  const [val, setVal] = useState('');
  return (
    <UserEmailPicker
      value={val}
      onChange={setVal}
      users={[
        { id: '1', email: 'alice@example.com', displayName: 'Alice Martin', status: 'ACTIVE' },
        { id: '2', email: 'bob@example.com', displayName: 'Bob Durand', status: 'INVITED' },
      ]}
      excludeEmails={['bob@example.com']}
      ariaLabel="Invite member"
    />
  );
}

describe('UserEmailPicker', () => {
  it('filters excluded users and allows selecting existing or inviting new email', async () => {
    const user = userEvent.setup();
    render(<ControlledPicker />);

    const input = screen.getByRole('combobox', { name: 'Invite member' });
    await user.click(input);
    expect(screen.getByText('alice@example.com')).toBeInTheDocument();
    expect(screen.queryByText('bob@example.com')).not.toBeInTheDocument();

    await user.type(input, 'new.user@example.org');
    expect(screen.getByText(/Invite new email/i)).toBeInTheDocument();
  });
});
