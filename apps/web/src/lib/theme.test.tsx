import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from './theme';
import { useTheme } from './theme-context';

function Probe() {
  const { theme, toggleTheme, branding } = useTheme();
  return (
    <div>
      <span data-testid="theme">{theme}</span>
      <span data-testid="title">{branding.appTitle}</span>
      <button type="button" onClick={toggleTheme}>
        toggle
      </button>
    </div>
  );
}

describe('ThemeProvider', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  it('toggles dark mode class, updates localStorage, and loads branding', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          preset: 'indigo-modern',
          appTitle: 'Custom Snow-BAM',
          primaryColor: '#4f46e5',
          primaryHoverColor: '#4338ca',
          darkPrimaryColor: '#818cf8',
          darkPrimaryHoverColor: '#6366f1',
          accentSecondaryColor: '#0ea5e9',
          logoDataUrl: '',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('title')).toHaveTextContent('Custom Snow-BAM');
      expect(document.title).toBe('Custom Snow-BAM');
    });

    await user.click(screen.getByRole('button', { name: 'toggle' }));
    expect(screen.getByTestId('theme')).toHaveTextContent('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('snow_bam_theme')).toBe('dark');
  });
});
