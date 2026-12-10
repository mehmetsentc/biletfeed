import type { NextConfig } from 'next';
import path from 'path';
import { corporateLegacyRedirects } from '@/lib/layout/corporate-links';

/** URL'sinde bilet kodu, doğrulama veya davet token'ı bulunan sayfalar. */
export const TOKEN_URL_PATHS = [
  '/bilet/:path*',
  '/davetiye/:path*',
  '/biletlerim/:id/yazdir',
  '/eventjoy/i/:path*'
];

const nextConfig: NextConfig = {
  async headers() {
    // 3D Secure: bankanın ACS sayfası iyzico çerçevesinin içinde açılır ve
    // her bankada farklı bir alan adındadır. Bu yüzden yalnızca güvenli ödeme
    // sayfasında frame-src tüm HTTPS kaynaklarına açılır; diğer sayfalar dar kalır.
    const buildCsp = (frameSrc: string) => [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://www.gstatic.com https://accounts.google.com https://va.vercel-scripts.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://accounts.google.com https://www.googleapis.com https://oauth2.googleapis.com https://www.google.com wss://*.firebaseio.com https://vitals.vercel-insights.com",
      `frame-src ${frameSrc}`,
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self' https://accounts.google.com https://*.firebaseapp.com https://*.iyzipay.com https://*.iyzico.com https://*.tosla.com",
      "frame-ancestors 'none'",
      "media-src 'self' blob:"
    ].join('; ');
    const defaultFrameSrc =
      "'self' https://accounts.google.com https://*.firebaseapp.com https://*.google.com https://apis.google.com https://www.gstatic.com https://*.iyzipay.com https://*.iyzico.com";
    const csp = buildCsp(defaultFrameSrc);
    // Aynı anahtarı ayarlayan sonraki kural öncekini ezer (Next.js headers).
    const securePaymentCsp = buildCsp(`${defaultFrameSrc} https:`);

    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(), geolocation=(self)'
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload'
          },
          { key: 'Content-Security-Policy', value: csp }
        ]
      },
      {
        source: '/:path*',
        headers: [
          {
            key: 'Cross-Origin-Opener-Policy',
            value: 'same-origin-allow-popups'
          }
        ]
      },
      {
        source: '/odeme/guvenli/:path*',
        headers: [{ key: 'Content-Security-Policy', value: securePaymentCsp }]
      },
      // URL'de bilet kodu / doğrulama ya da davet token'ı taşıyan sayfalar: sayfanın
      // kendi alt kaynakları (font, CSS, script, görsel) dahil hiçbir isteğe Referer
      // gönderilmez. <meta name="referrer"> <head>'deki önden yüklemelerden sonra
      // geldiği için tek başına yetmiyordu (aynı köken isteklerde tam URL gidiyordu).
      ...TOKEN_URL_PATHS.map((source) => ({
        source,
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }]
      })),
      // Preview / staging dağıtımları arama motorlarına kapalı (sayfa düzeyi
      // metadata'dan bağımsız, her yanıtta). Production etkilenmez.
      ...(process.env.VERCEL_ENV === 'preview'
        ? [{ source: '/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }]
        : [])
    ];
  },
  async redirects() {
    const panelBase =
      process.env.NEXT_PUBLIC_PANEL_URL || 'https://panel.biletfeed.com';
    const legacyCorporate = corporateLegacyRedirects.map((item) => ({
      ...item,
      permanent: true
    }));
    return [
      ...legacyCorporate,
      {
        source: '/dashboard',
        destination: `${panelBase}/baslangic`,
        permanent: true
      },
      {
        source: '/dashboard/:path*',
        destination: `${panelBase}/:path*`,
        permanent: true
      }
    ];
  },
  // Proje kökünü sabitle — /Users/user/package-lock.json yanlış root seçimine neden oluyordu
  outputFileTracingRoot: path.join(__dirname),
  turbopack: {
    root: path.join(__dirname)
  },
  serverExternalPackages: [
    'firebase-admin',
    '@prisma/client',
    'prisma',
    'pdfkit',
    'fontkit',
    'linebreak',
    'isomorphic-dompurify',
    'jsdom',
    'iyzipay'
  ],
  outputFileTracingIncludes: {
    '/api/**/*': [
      './node_modules/pdfkit/js/data/**',
      './assets/fonts/**'
    ],
    '/api/tickets/**': ['./assets/fonts/**'],
    '/api/invitations/**': ['./assets/fonts/**'],
    '/api/admin/accounting/**': [
      './node_modules/pdfkit/js/data/**',
      './assets/fonts/**'
    ]
  },
  experimental: {
    optimizePackageImports: ['lucide-react', 'date-fns'],
  },
  webpack: (config, { dev }) => {
    if (dev) {
      // Bozuk disk cache → ETIMEDOUT; dev'de cache kapat
      config.cache = false;
    }
    return config;
  },
  images: {
    // Next Image optimizer: sizes/srcset ile viewport’a uygun boyut (LCP/bandwidth)
    // Harici CDN’ler remotePatterns’te; bozulan URL’ler bileşen onError ile düşer
    formats: ['image/avif', 'image/webp'],
    deviceSizes: [390, 640, 750, 828, 1080, 1200, 1440, 1920],
    imageSizes: [48, 64, 96, 128, 160, 256, 384],
    minimumCacheTTL: 60 * 60 * 24 * 7,
    remotePatterns: [
      // Firebase Storage
      { protocol: 'https', hostname: 'firebasestorage.googleapis.com' },
      { protocol: 'https', hostname: 'storage.googleapis.com' },
      // Bubilet
      { protocol: 'https', hostname: 'cdn.bubilet.com.tr' },
      { protocol: 'https', hostname: 'www.bubilet.com.tr' },
      { protocol: 'https', hostname: 'bubilet.com.tr' },
      // Biletix
      { protocol: 'https', hostname: 'www.biletix.com' },
      { protocol: 'https', hostname: 'biletix.com' },
      { protocol: 'https', hostname: 'cdn.biletix.com' },
      { protocol: 'https', hostname: 'images.biletix.com' },
      { protocol: 'https', hostname: 'img.biletix.com' },
      { protocol: 'https', hostname: 'static.biletix.com' },
      // Passo
      { protocol: 'https', hostname: 'passo.com.tr' },
      { protocol: 'https', hostname: 'www.passo.com.tr' },
      { protocol: 'https', hostname: 'cdn.passo.com.tr' },
      { protocol: 'https', hostname: 'images.passo.com.tr' },
      { protocol: 'https', hostname: 'img.passo.com.tr' },
      { protocol: 'https', hostname: 'image.passo.com.tr' },  // API image CDN
      // Biletino
      { protocol: 'https', hostname: 'www.biletino.com' },
      { protocol: 'https', hostname: 'biletino.com' },
      { protocol: 'https', hostname: 'cdn.biletino.com' },
      { protocol: 'https', hostname: 'images.biletino.com' },
      // Biletino S3 (etkinlik görselleri buradan geliyor)
      { protocol: 'https', hostname: 'resources-biletino.s3.eu-west-1.amazonaws.com' },
      { protocol: 'https', hostname: '*.s3.eu-west-1.amazonaws.com' },
      { protocol: 'https', hostname: '*.s3.amazonaws.com' },
      {
        protocol: 'https',
        hostname: 'resources-biletino.s3.eu-west-1.amazonaws.com'
      },
      {
        protocol: 'https',
        hostname: 'resources-biletino.s3-eu-west-1.amazonaws.com'
      },
      // Biletimo
      { protocol: 'https', hostname: 'www.biletimo.com' },
      { protocol: 'https', hostname: 'biletimo.com' },
      { protocol: 'https', hostname: 'cdn.biletimo.com' },
      // Genel CDN'ler
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: 'res.cloudinary.com' },
      { protocol: 'https', hostname: 'i.imgur.com' }
    ]
  }
};

export default nextConfig;
