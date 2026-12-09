/**
 * Design tokens shared by the business app, customer app and admin dashboard.
 * Framework-agnostic (plain values); React Native components live in each app's
 * `src/ui` folder and consume these tokens.
 */
export const palette = {
  ink: '#0E0F12',
  charcoal: '#17191E',
  graphite: '#23262D',
  slate: '#3A3F4A',
  mist: '#8A90A0',
  cloud: '#E7E9EE',
  paper: '#F7F7F5',
  white: '#FFFFFF',
  brass: '#C8A15A', // primary accent – barber brass
  brassDark: '#A9843F',
  brassLight: '#E9D3A4',
  oxblood: '#7A2E2E', // barber-pole stripe and leather-chair red
  oxbloodLight: '#F3E3E1',
  success: '#2F9E6B',
  warning: '#D99A1E',
  danger: '#D2483F',
  info: '#3E7BD6',
} as const;

export interface ThemeColors {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  primary: string;
  primaryText: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
}

export const lightColors: ThemeColors = {
  background: palette.paper,
  surface: palette.white,
  surfaceAlt: '#EFEFEA',
  border: palette.cloud,
  text: palette.ink,
  textMuted: '#5B6170',
  primary: palette.brassDark,
  primaryText: palette.white,
  success: palette.success,
  warning: palette.warning,
  danger: palette.danger,
  info: palette.info,
};

export const darkColors: ThemeColors = {
  background: palette.ink,
  surface: palette.charcoal,
  surfaceAlt: palette.graphite,
  border: '#2C3038',
  text: '#F2F2EF',
  textMuted: palette.mist,
  primary: palette.brass,
  primaryText: palette.ink,
  success: '#3DBB82',
  warning: '#F0B13A',
  danger: '#E8645B',
  info: '#6B9BE6',
};

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;
export const radius = { sm: 6, md: 10, lg: 16, pill: 999 } as const;

export const typography = {
  /** Cairo covers Arabic + Latin with a consistent geometric feel. */
  fontFamily: { regular: 'Cairo_400Regular', medium: 'Cairo_600SemiBold', bold: 'Cairo_700Bold' },
  size: { caption: 12, body: 15, bodyLg: 17, title: 20, headline: 26, display: 34 },
  lineHeight: { caption: 16, body: 22, bodyLg: 24, title: 28, headline: 34, display: 42 },
} as const;

export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

/** Maps domain statuses to badge tones so every app shows them identically. */
export const statusTone: Record<string, StatusTone> = {
  pending: 'warning',
  confirmed: 'info',
  checked_in: 'info',
  in_progress: 'info',
  completed: 'success',
  cancelled: 'neutral',
  no_show: 'danger',
  waiting: 'warning',
  called: 'info',
  serving: 'info',
  skipped: 'neutral',
  draft: 'neutral',
  issued: 'warning',
  partially_paid: 'warning',
  paid: 'success',
  voided: 'neutral',
  refunded: 'danger',
  partially_refunded: 'danger',
  trial: 'info',
  active: 'success',
  past_due: 'warning',
  expired: 'danger',
  suspended: 'danger',
  closed: 'neutral',
};

export function toneColor(tone: StatusTone, colors: ThemeColors): string {
  switch (tone) {
    case 'info': return colors.info;
    case 'success': return colors.success;
    case 'warning': return colors.warning;
    case 'danger': return colors.danger;
    default: return colors.textMuted;
  }
}
