import type { MetadataRoute } from 'next';
import { siteConfig } from '@/lib/config/site';
import { isEventJoyEnabled } from '@/lib/config/features';
import { getDeploymentEnv } from '@/lib/runtime/deployment-env';

export default function robots(): MetadataRoute.Robots {
  const baseUrl = siteConfig.url;

  // Preview / staging: tamamen kapalı, site haritası ilan edilmez.
  if (getDeploymentEnv() === 'preview') {
    return { rules: [{ userAgent: '*', disallow: '/' }] };
  }

  const disallow = [
    '/dashboard/',
    '/organizator-panel/',
    '/admin/',
    '/api/',
    '/giris',
    '/kayit',
    '/sifremi-unuttum',
    '/odeme/',
    '/profil',
    '/biletlerim',
    '/siparislerim',
    '/takip-ettiklerim',
    '/favorilerim',
    '/ilgi-alanlari',
    '/bildirimler'
  ];

  if (isEventJoyEnabled) {
    disallow.splice(4, 0, '/eventjoy/');
  }

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow
      }
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
    host: baseUrl
  };
}
