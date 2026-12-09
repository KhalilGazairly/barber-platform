import { useColorScheme } from 'react-native';
import { ThemeColors, darkColors, lightColors, radius, spacing, typography } from '@barber/design-system';

export interface Theme { dark: boolean; colors: ThemeColors; spacing: typeof spacing; radius: typeof radius; type: typeof typography }

/** Light/dark follows the OS setting. */
export function useTheme(): Theme {
  const dark = useColorScheme() === 'dark';
  return { dark, colors: dark ? darkColors : lightColors, spacing, radius, type: typography };
}
