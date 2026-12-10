/**
 * Design tokens shared by the business app, customer app and admin dashboard.
 * Framework-agnostic (plain values); React Native components live in each app's
 * `src/ui` folder and consume these tokens.
 */
export const palette = {
  ink: '#080706', // deepest black: heroes and tickets, a step below the page
  charcoal: '#16130F',
  graphite: '#221E18',
  slate: '#3A342B',
  mist: '#A39B8E',
  cloud: '#E9E3D8',
  paper: '#F6F1E8', // warm off-white, like the shop's printed menu
  white: '#FFFFFF',
  brass: '#C9A063', // primary accent – barber brass / gold leaf
  brassDark: '#A47B3F',
  brassLight: '#E6D2AE',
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
  /** Gold wash behind selected rows, chips and icon tiles. */
  primarySoft: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
}

export const lightColors: ThemeColors = {
  background: palette.paper,
  surface: palette.white,
  surfaceAlt: '#EFE9DE',
  border: '#E4DCCD',
  text: '#15120E',
  textMuted: '#6B6255',
  primary: palette.brassDark,
  primaryText: palette.white,
  primarySoft: '#F4EAD5',
  success: palette.success,
  warning: palette.warning,
  danger: palette.danger,
  info: palette.info,
};

/**
 * The brand look: a dark, warm shop interior with gold accents
 * (leather, walnut and brass), the default in every app.
 */
export const darkColors: ThemeColors = {
  background: '#0F0D0A',
  surface: '#18150F',
  surfaceAlt: '#221E17',
  border: '#2F2920',
  text: '#F4EFE6',
  textMuted: '#A39B8E',
  primary: palette.brass,
  primaryText: '#16120B',
  primarySoft: 'rgba(201,160,99,0.14)',
  success: '#4CB782',
  warning: '#E3A93B',
  danger: '#E2645A',
  info: '#7FA6D9',
};

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;
export const radius = { sm: 4, md: 8, lg: 12, pill: 999 } as const;

export const typography = {
  /** Cairo covers Arabic + Latin with a consistent geometric feel for reading and numbers. */
  fontFamily: { regular: 'Cairo_400Regular', medium: 'Cairo_600SemiBold', bold: 'Cairo_700Bold' },
  /** Amiri, a classic Naskh with a book-serif Latin, sets screen titles and headings like a shop sign. */
  displayFamily: 'Amiri_700Bold',
  size: { caption: 12, body: 15, bodyLg: 17, title: 21, headline: 28, display: 38 },
  lineHeight: { caption: 16, body: 22, bodyLg: 24, title: 32, headline: 42, display: 56 },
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
