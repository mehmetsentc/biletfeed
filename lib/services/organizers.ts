import { prisma, isDatabaseConfigured, ensureDbConnection } from '@/lib/db/prisma';
import { upcomingStartFilter } from '@/lib/events/upcoming';
import type { MockOrganizer } from '@/lib/data/mock-organizers';

function toMockOrganizer(row: {
  id: string;
  slug: string;
  name: string;
  description: string;
  logo: string | null;
  coverImage: string | null;
  followerCount: number;
  verified: boolean;
  socialLinks?: unknown;
  _count?: { events: number };
}): MockOrganizer {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    logo: row.logo ?? undefined,
    // Kapak yoksa stok fotoğraf yerine OrganizerCover marka zemini gösterir
    coverImage: row.coverImage || undefined,
    followerCount: row.followerCount,
    eventCount: row._count?.events ?? 0,
    verified: row.verified,
    socialLinks: row.socialLinks
  };
}

export async function getOrganizerBySlug(
  slug: string
): Promise<MockOrganizer | undefined> {
  // DB yoksa örnek organizatör gösterilmez
  if (!isDatabaseConfigured()) return undefined;
  await ensureDbConnection();
  const row = await prisma.organizer.findFirst({
    where: { slug, deletedAt: null },
    include: { _count: { select: { events: true } } }
  });
  return row ? toMockOrganizer(row) : undefined;
}

/** Herkese açık organizatör dizini kartı — yalnız gösterime uygun alanlar. */
export interface PublicOrganizerDirectoryItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  logo?: string;
  coverImage?: string;
  followerCount: number;
  verified: boolean;
  /** Yayında veya tamamlanmış, silinmemiş iç kaynak etkinlik sayısı */
  eventCount: number;
  /** Yayında ve henüz başlamamış etkinlik sayısı */
  upcomingCount: number;
}

export type PublicOrganizerDirectoryResult =
  | { ok: true; organizers: PublicOrganizerDirectoryItem[] }
  | { ok: false; organizers: [] };

/** Dizinde sayılan etkinlikler (profil sayfasıyla aynı görünürlük kuralı). */
export const directoryEventWhere = {
  deletedAt: null,
  status: { in: ['published', 'completed'] as ('published' | 'completed')[] },
  listingType: 'internal' as const
};

/**
 * /organizatorler için gerçek organizatör listesi.
 * - Yalnız onaylı ve silinmemiş organizatörler.
 * - Şirket, IBAN, fatura, iletişim alanları seçilmez.
 * - Sorgu hatası boş listeyle karıştırılmasın diye ayrı döner.
 */
export async function getPublicOrganizerDirectory(
  now = new Date()
): Promise<PublicOrganizerDirectoryResult> {
  if (!isDatabaseConfigured()) return { ok: true, organizers: [] };
  try {
    await ensureDbConnection();
    const rows = await prisma.organizer.findMany({
      where: { deletedAt: null, status: 'approved' },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        logo: true,
        coverImage: true,
        followerCount: true,
        verified: true,
        _count: { select: { events: { where: directoryEventWhere } } }
      },
      orderBy: [{ verified: 'desc' }, { followerCount: 'desc' }, { name: 'asc' }],
      take: 200
    });
    const upcoming = rows.length
      ? await prisma.event.groupBy({
          by: ['organizerId'],
          where: {
            organizerId: { in: rows.map((r) => r.id) },
            deletedAt: null,
            status: 'published',
            listingType: 'internal',
            ...upcomingStartFilter(now)
          },
          _count: { _all: true }
        })
      : [];
    const upcomingBy = new Map(
      upcoming.map((u) => [u.organizerId as string, u._count._all])
    );
    return {
      ok: true,
      organizers: rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        description: r.description,
        logo: r.logo ?? undefined,
        coverImage: r.coverImage || undefined,
        followerCount: r.followerCount,
        verified: r.verified === true,
        eventCount: r._count.events,
        upcomingCount: upcomingBy.get(r.id) ?? 0
      }))
    };
  } catch (error) {
    console.error('[organizers] dizin sorgusu başarısız', error instanceof Error ? error.message : 'unknown');
    return { ok: false, organizers: [] };
  }
}
