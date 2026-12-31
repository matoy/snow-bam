import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UiBrandingConfigSchema } from '@snow-bam/shared';
import '../i18n';
import { ThemeProvider } from '../lib/theme';
import { AppearanceSettingsTab } from './AppearanceSettingsTab';

describe('AppearanceSettingsTab', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('saves updated app title and notifies parent', async () => {
    const initial = UiBrandingConfigSchema.parse({});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/api/v1/branding')) {
        return new Response(JSON.stringify(initial), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ...initial, appTitle: 'Acme Ops' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const onSaved = vi.fn();
    const onMessage = vi.fn();
    const user = userEvent.setup();

    render(
      <ThemeProvider>
        <AppearanceSettingsTab initialConfig={initial} onSaved={onSaved} onMessage={onMessage} />
      </ThemeProvider>,
    );

    const input = screen.getByDisplayValue('Snow-BAM');
    await user.clear(input);
    await user.type(input, 'Acme Ops');
    await user.click(screen.getByRole('button', { name: /Save/i }));

    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ appTitle: 'Acme Ops' }));
    expect(onMessage).toHaveBeenCalledWith(true, expect.any(String));
  });
});
