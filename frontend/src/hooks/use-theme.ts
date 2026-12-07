import { useThemeContext, type Theme } from '../providers/theme-provider';

export type { Theme };

export function useTheme() {
  return useThemeContext();
}
