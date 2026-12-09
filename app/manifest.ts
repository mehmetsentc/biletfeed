import type { MetadataRoute } from 'next';
import { brandAssetUrl, brandLogos } from '@/lib/config/brand-theme';
import { siteConfig } from '@/lib/config/site';
import { brandColors } from '@/lib/config/design-tokens';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: siteConfig.name,
    short_name: 'BiletFeed',
    description: siteConfig.description,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: brandColors.black,
    theme_color: brandColors.neonLime,
    lang: 'tr',
    dir: 'ltr',
    orientation: 'portrait-primary',
    categories: ['entertainment', 'lifestyle', 'shopping'],
    prefer_related_applications: true,
    related_applications: [
      {
        platform: 'itunes',
        url: process.env.NEXT_PUBLIC_APP_STORE_URL || `${siteConfig.url}/mobil-uygulama`,
        id: 'com.biletfeed.app'
      },
      {
        platform: 'play',
        url: process.env.NEXT_PUBLIC_PLAY_STORE_URL || `${siteConfig.url}/mobil-uygulama`,
        id: 'com.biletfeed.app'
      }
    ],
    icons: [
      {
        src: brandAssetUrl(brandLogos.favicon),
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any'
      },
      {
        src: brandAssetUrl('/brand/favicon-192.png'),
        sizes: '192x192',
        type: 'image/png',
        // Favicon güvenli alan (safe zone) içermediği için maskable beyan edilmez
        purpose: 'any'
      }
    ]
    // GÖREV 08: sahte ekran görüntüleri kaldırıldı (favicon, yanlış boyut beyanı). Gerçek
    // public/brand/screenshot-*.png eklendiğinde screenshots yeniden tanımlanabilir.
  };
}
