import type { MetadataRoute } from 'next';
import { SUPPORTED_CITIES } from '@/lib/location/cities';
import { siteConfig } from '@/lib/config/site';
import { getUpcomingCountsByCitySlug } from '@/lib/seo/city-indexing';
import { isEventJoyEnabled } from '@/lib/config/features';
import { isDatabaseConfigured } from '@/lib/db/prisma';
import { prisma } from '@/lib/db/prisma';
import { getCategories, getCities } from '@/lib/services/events';

// Build anında dondurulmasın: geçmiş etkinlikler saatlik düşsün
export const revalidate = 3600;

const staticRoutes = [
  '',
  '/etkinlikler',
  '/feed',
  '/kategoriler',
  '/sehirler',
  '/mekanlar',
  '/organizatorler',
  '/hakkimizda',
  '/iletisim',
  '/sss',
  '/kosullar',
  '/gizlilik',
  '/organizator-sozlesmesi',
  '/cerezler',
  '/iade-iptal',
  '/mesafeli-satis',
  '/yardim',
  '/kariyer',
  ...(isEventJoyEnabled ? ['/eventjoy' as const] : [])
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = siteConfig.url;
  const now = new Date();

  const staticEntries: MetadataRoute.Sitemap = staticRoutes.map((path) => ({
    url: `${baseUrl}${path}`,
    lastModified: now,
    changeFrequency: path === '' ? 'daily' : 'weekly',
    priority: path === '' ? 1 : 0.8
  }));

  // Yalnızca yaklaşan etkinliği olan iller (DB yoksa önceki davranış: hepsi)
  const cityCounts = await getUpcomingCountsByCitySlug(now);
  const cityEventPages: MetadataRoute.Sitemap = SUPPORTED_CITIES.filter(
    (city) => !cityCounts || (cityCounts.get(city.slug) ?? 0) > 0
  ).map((city) => ({
    url: `${baseUrl}/${city.slug}-etkinlikleri`,
    lastModified: now,
    changeFrequency: 'daily' as const,
    priority: 0.85
  }));

  const [categories, cities] = await Promise.all([
    getCategories(),
    getCities()
  ]);

  const categoryEntries: MetadataRoute.Sitemap = categories.map((category) => ({
    url: `${baseUrl}/kategoriler/${category.slug}`,
    lastModified: now,
    changeFrequency: 'weekly' as const,
    priority: 0.75
  }));

  const cityEntries: MetadataRoute.Sitemap = cities.map((city) => ({
    url: `${baseUrl}/sehirler/${city.slug}`,
    lastModified: now,
    changeFrequency: 'weekly' as const,
    priority: 0.75
  }));

  const catalogEntries = [
    ...cityEventPages,
    ...categoryEntries,
    ...cityEntries
  ];

  if (!isDatabaseConfigured()) {
    return [...staticEntries, ...catalogEntries];
  }

  try {
    const [events, organizers, feedPosts] = await Promise.all([
      prisma.event.findMany({
        where: { status: 'published', deletedAt: null, startDate: { gte: now } },
        select: { slug: true, updatedAt: true }
      }),
      prisma.organizer.findMany({
        where: { deletedAt: null, status: 'approved' },
        select: { slug: true, updatedAt: true }
      }),
      prisma.feedPost.findMany({
        where: { status: 'published', deletedAt: null },
        select: { slug: true, updatedAt: true, publishedAt: true }
      })
    ]);

    return [
      ...staticEntries,
      ...catalogEntries,
      ...events.map((e) => ({
        url: `${baseUrl}/etkinlik/${e.slug}`,
        lastModified: e.updatedAt,
        changeFrequency: 'daily' as const,
        priority: 0.9
      })),
      ...organizers.map((o) => ({
        url: `${baseUrl}/organizator/${o.slug}`,
        lastModified: o.updatedAt,
        changeFrequency: 'weekly' as const,
        priority: 0.7
      })),
      ...feedPosts.map((p) => ({
        url: `${baseUrl}/feed/${p.slug}`,
        lastModified: p.publishedAt ?? p.updatedAt,
        changeFrequency: 'daily' as const,
        priority: 0.8
      }))
    ];
  } catch {
    return [...staticEntries, ...catalogEntries];
  }
}
