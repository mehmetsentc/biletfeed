/**
 * BiletFeed Design System v3 — TypeScript token referansı (GÖREV 05, 2026-12-08)
 * Tek CSS kaynağı: app/theme.css. Bu dosya CSS değişkeni kullanılamayan yerler
 * (e-posta HTML, SVG/PDF üretimi, manifest, OG görselleri) içindir ve değerleri
 * theme.css ile AYNIDIR (lib/config/design-tokens.test.ts doğrular).
 *
 * Resmi marka renkleri (orijinal logo dosyalarından):
 *   Primary Neon Lime #D9F61A · Brand Black #000000 · Brand White #FFFFFF
 * Eski #DFFF00 (hatalı neon) ve #FF8A00 (eski turuncu marka) KULLANILMAZ.
 * Neon yalnızca vurgu/dolgu içindir; açık zeminde metin rengi olamaz (1,2:1).
 * Neon dolgu üzerindeki metin/ikon her zaman siyahtır (17,2:1).
 */
export const brandColors = {
  neonLime: '#D9F61A',
  black: '#000000',
  white: '#FFFFFF'
} as const;

/** Neon'un saydam kullanımları (rgba) — tek yerden */
export function neonAlpha(alpha: number): string {
  return `rgba(217, 246, 26, ${alpha})`;
}

export const designTokens = {
  color: {
    /** @deprecated `neon` kullanın — isim geriye dönük uyumluluk için korunuyor */
    orange: {
      50: '#FBFEE8',
      100: '#FBFEE8',
      200: '#F2FCAF',
      300: '#EAFA81',
      400: '#E1F848',
      500: brandColors.neonLime,
      600: '#BFD817',
      700: '#98AC12',
      800: '#6D7B0D',
      900: '#454F08',
      950: '#272C05'
    },
    neon: {
      DEFAULT: brandColors.neonLime,
      hover: '#E1F848',
      pressed: '#BFD817',
      lightSurface: '#FBFEE8',
      softBorder: '#F2FCAF',
      transparent: neonAlpha(0.08),
      focusRing: neonAlpha(0.45),
      glow: neonAlpha(0.25),
      on: brandColors.black
    },
    primary: brandColors.neonLime,
    primaryLight: '#E1F848',
    primaryHover: '#E1F848',
    primaryPressed: '#BFD817',
    primarySoft: '#FBFEE8',
    primarySurface: '#FBFEE8',
    primaryBorder: '#F2FCAF',
    neutral: {
      white: brandColors.white,
      offWhite: '#FAFAFA',
      gray50: '#F7F7F7',
      gray100: '#EFEFEF',
      gray200: '#E4E4E4',
      gray300: '#D2D2D2',
      gray400: '#A5A5A5',
      gray500: '#7A7A7A',
      gray600: '#555555',
      gray700: '#3A3A3A',
      gray800: '#242424',
      gray900: '#111111',
      black: brandColors.black
    },
    text: {
      primary: brandColors.black,
      secondary: '#555555',
      muted: '#737373',
      disabled: '#B4B4B4',
      inverse: brandColors.white,
      link: brandColors.black,
      linkHover: brandColors.black
    },
    light: {
      background: brandColors.white,
      surface: '#FAFAFA',
      card: brandColors.white,
      sidebar: brandColors.white,
      navbar: brandColors.white,
      divider: '#ECECEC',
      input: brandColors.white,
      secondary: '#FAFAFA',
      muted: '#F7F7F7'
    },
    dark: {
      background: brandColors.black,
      surface: '#0B0B0B',
      card: '#111111',
      cardElevated: '#181818',
      sidebar: brandColors.black,
      navbar: brandColors.black,
      border: '#232323',
      input: '#111111'
    },
    status: {
      success: '#15803D',
      successSoft: '#DCFCE7',
      warning: '#D97706',
      warningText: '#B45309',
      warningSoft: '#FEF3C7',
      danger: '#DC2626',
      dangerSoft: '#FEE2E2',
      info: '#2563EB',
      infoSoft: '#DBEAFE'
    }
  },
  radius: {
    sm: 10,
    button: 18,
    input: 16,
    badge: 999,
    card: 24,
    cardLg: 28,
    dialog: 28,
    image: 24,
    full: 9999
  },
  shadow: {
    card: '0 1px 2px rgba(5, 5, 5, 0.03), 0 12px 32px rgba(5, 5, 5, 0.05)',
    cardHover: '0 20px 48px rgba(5, 5, 5, 0.09)',
    focus: `0 0 0 2px ${brandColors.black}, 0 0 0 5px ${neonAlpha(0.45)}`
  },
  spacing: [4, 8, 12, 16, 20, 24, 32, 48, 64] as const,
  motion: {
    fast: 180,
    normal: 220,
    slow: 250,
    ease: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)'
  },
  category: {
    accent: 'var(--category-accent)'
  },
  typography: {
    fontFamily:
      'var(--font-geist-sans), var(--font-inter), ui-sans-serif, system-ui, sans-serif',
    display: { size: '2.75rem', weight: 800, lineHeight: 1.1 },
    heading: { size: '2rem', weight: 800, lineHeight: 1.2 },
    title: { size: '1.25rem', weight: 700, lineHeight: 1.3 },
    subtitle: { size: '1rem', weight: 600, lineHeight: 1.4 },
    body: { size: '1rem', weight: 400, lineHeight: 1.6 },
    caption: { size: '0.75rem', weight: 500, lineHeight: 1.5 },
    label: { size: '0.6875rem', weight: 600, lineHeight: 1.4, letterSpacing: '0.06em' }
  }
} as const;

export type DesignTokens = typeof designTokens;
