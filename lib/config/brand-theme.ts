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
  /** Açık tema: resmî karar (06.4) — tamamen siyah logo; logo-dark (lime "feed") arşivde */
  forLightSurface: '/brand/logo-mono-black-sm.png',
  /** Yüksek çözünürlük — e-posta, OG, basılı */
  forDarkSurfaceHiRes: '/brand/logo-light.png',
  forLightSurfaceHiRes: '/brand/logo-mono-black.png',
  favicon: '/brand/favicon.png'
} as const;

export const brandAssetsVersion = '24';

export function brandAssetUrl(path: string): string {
  return `${path}?v=${brandAssetsVersion}`;
}

export type BrandTheme = typeof brandTheme;
