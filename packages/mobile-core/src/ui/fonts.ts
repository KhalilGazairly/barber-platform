import { TextStyle } from 'react-native';
import { useFonts } from 'expo-font';
// Per-weight entry points, so only the three faces we use are bundled (not all nine).
import { Cairo_400Regular } from '@expo-google-fonts/cairo/400Regular';
import { Cairo_600SemiBold } from '@expo-google-fonts/cairo/600SemiBold';
import { Cairo_700Bold } from '@expo-google-fonts/cairo/700Bold';
import { typography } from '@barber/design-system';

export type FontWeight = 'regular' | 'medium' | 'bold';

/**
 * Cairo is loaded as one family per weight, so text picks its weight through fontFamily.
 * fontWeight is left unset: with a custom font Android falls back to the system font for
 * weights it can't match, and browsers would draw a fake bold on top of the bold face.
 */
export function font(weight: FontWeight = 'regular'): TextStyle {
  return { fontFamily: typography.fontFamily[weight] };
}

/** Loads the Cairo faces; true once they're ready (or failed, so the app still renders with the system font). */
export function useCairoFonts(): boolean {
  const [loaded, error] = useFonts({ Cairo_400Regular, Cairo_600SemiBold, Cairo_700Bold });
  return loaded || !!error;
}
