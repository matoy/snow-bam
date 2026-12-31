import { createContext, useContext } from 'react';
import { UiBrandingConfigSchema, type UiBrandingConfig } from '@snow-bam/shared';

export type Theme = 'light' | 'dark';

export const DEFAULT_BRANDING: UiBrandingConfig = UiBrandingConfigSchema.parse({});

export interface ThemeContextValue {
  theme: Theme;
  setTheme: (next: Theme) => void;
  toggleTheme: () => void;
  branding: UiBrandingConfig;
  applyBranding: (next: UiBrandingConfig) => void;
  refreshBranding: () => Promise<void>;
}

export const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  setTheme: () => {},
  toggleTheme: () => {},
  branding: DEFAULT_BRANDING,
  applyBranding: () => {},
  refreshBranding: async () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}
