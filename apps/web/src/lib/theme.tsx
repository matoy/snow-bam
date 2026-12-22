import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { UiBrandingConfigSchema, type UiBrandingConfig } from '@snow-bam/shared';

type Theme = 'light' | 'dark';

const DEFAULT_BRANDING: UiBrandingConfig = UiBrandingConfigSchema.parse({});

interface ThemeContextValue {
  theme: Theme;
  setTheme: (next: Theme) => void;
  toggleTheme: () => void;
  branding: UiBrandingConfig;
  applyBranding: (next: UiBrandingConfig) => void;
  refreshBranding: () => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  setTheme: () => {},
  toggleTheme: () => {},
  branding: DEFAULT_BRANDING,
  applyBranding: () => {},
  refreshBranding: async () => {},
});

function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem('snow_bam_theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore storage errors
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(79, 70, 229, ${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(getInitialTheme);
  const [branding, setBranding] = useState<UiBrandingConfig>(DEFAULT_BRANDING);

  const refreshBranding = useCallback(async () => {
    try {
      const resp = await fetch('/api/v1/branding', { credentials: 'include' });
      if (!resp.ok) return;
      const json = (await resp.json()) as unknown;
      const parsed = UiBrandingConfigSchema.safeParse(json);
      if (parsed.success) setBranding(parsed.data);
    } catch {
      // Keep default branding if unreachable
    }
  }, []);

  useEffect(() => {
    void refreshBranding();
  }, [refreshBranding]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.style.colorScheme = theme;
    try {
      localStorage.setItem('snow_bam_theme', theme);
    } catch {
      // Ignore storage errors
    }

    const accent = theme === 'dark' ? branding.darkPrimaryColor : branding.primaryColor;
    const accentHover =
      theme === 'dark' ? branding.darkPrimaryHoverColor : branding.primaryHoverColor;
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-hover', accentHover);
    root.style.setProperty('--accent-soft', hexToRgba(accent, theme === 'dark' ? 0.18 : 0.11));
    if (branding.accentSecondaryColor) {
      root.style.setProperty('--accent-secondary', branding.accentSecondaryColor);
    } else {
      root.style.removeProperty('--accent-secondary');
    }
    if (branding.appTitle) {
      document.title = branding.appTitle;
    }
  }, [theme, branding]);

  const setTheme = (next: Theme) => setThemeState(next);
  const toggleTheme = () => setThemeState((t) => (t === 'dark' ? 'light' : 'dark'));

  return (
    <ThemeContext.Provider
      value={{
        theme,
        setTheme,
        toggleTheme,
        branding,
        applyBranding: setBranding,
        refreshBranding,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
