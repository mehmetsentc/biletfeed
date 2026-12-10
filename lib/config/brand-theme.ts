import { designTokens } from '@/lib/config/design-tokens';

/** BiletFeed marka renkleri — logo referans (#D9F61A Neon Lime, TEK aksan rengi; bkz. design-tokens.brandColors) */
export const brandTheme = {
  orange: designTokens.color.primary,
  orangeLight: designTokens.color.primaryLight,
  orangeHover: designTokens.color.primaryHover,
  orangePressed: designTokens.color.primaryPressed,
  orangeSoft: designTokens.color.primarySoft,
  orangeSurface: designTokens.color.primarySurface,
  orangeBorder: designTokens.color.primaryBorder,
  orangeScale: designTokens.color.orange,
  black: designTokens.color.text.primary,
  white: designTokens.color.text.inverse,
  surfaceDark: designTokens.color.dark.background,
  surfaceElevated: designTokens.color.dark.surface,
  surfaceCard: designTokens.color.dark.card,
  hero: designTokens.color.light.background,
  gray: {
    50: designTokens.color.light.background,
    100: designTokens.color.light.muted,
    400: designTokens.color.text.disabled,
    500: designTokens.color.text.muted,
    600: designTokens.color.text.secondary,
    900: designTokens.color.text.primary
  }
} as const;

export const brandLogos = {
  /** UI header/footer — 480px geniş; büyük PNG (1658px) yalnızca OG/e-posta için */
  forDarkSurface: '/brand/logo-light-sm.png',
  forLightSurface: '/brand/logo-dark-sm.png',
  /**
   * Açık temalı arayüz (header, auth, hesap, panel): aynı geometri, tamamen siyah.
   * Lime "feed" beyaz zeminde ≈1.2:1 kontrastta kalıyordu. Üretim:
   * scripts/brand/generate-logo-mono.py (logo-dark alfa kanalı birebir).
   */
  forLightSurfaceUi: '/brand/logo-mono-black-sm.png',
  /** Yüksek çözünürlük — e-posta, OG, basılı */
  forDarkSurfaceHiRes: '/brand/logo-light.png',
  forLightSurfaceHiRes: '/brand/logo-dark.png',
  favicon: '/brand/favicon.png'
} as const;

export const brandAssetsVersion = '23';

export function brandAssetUrl(path: string): string {
  return `${path}?v=${brandAssetsVersion}`;
}

export type BrandTheme = typeof brandTheme;
