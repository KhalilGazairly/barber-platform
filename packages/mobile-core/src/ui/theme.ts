import { ThemeColors, darkColors, radius, spacing, typography } from '@barber/design-system';
import { displayFont } from './fonts';

export interface Theme { dark: boolean; colors: ThemeColors; spacing: typeof spacing; radius: typeof radius; type: typeof typography }

const THEME: Theme = { dark: true, colors: darkColors, spacing, radius, type: typography };

/**
 * The apps wear the brand's dark shop-interior look on every device (gold on warm black),
 * so photos, the barber pole and gold accents read the same everywhere.
 */
export function useTheme(): Theme {
  return THEME;
}

/** Stack header options matching the theme: dark bar, serif title, gold back arrow. */
export function useHeaderOptions() {
  const t = useTheme();
  return {
    headerStyle: { backgroundColor: t.colors.background },
    headerShadowVisible: false,
    headerTintColor: t.colors.primary,
    headerTitleStyle: { ...displayFont(), color: t.colors.text, fontSize: 20 },
    headerTitleAlign: 'center' as const,
    contentStyle: { backgroundColor: t.colors.background },
  };
}
