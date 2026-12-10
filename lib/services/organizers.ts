import { prisma, isDatabaseConfigured, ensureDbConnection } from '@/lib/db/prisma';
import {
  mockOrganizers,
  type MockOrganizer,
  getOrganizerBySlug as getMockOrganizerBySlug
} from '@/lib/data/mock-organizers';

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

export async function getAllOrganizers(): Promise<MockOrganizer[]> {
  if (!isDatabaseConfigured()) return mockOrganizers;
  await ensureDbConnection();
  const rows = await prisma.organizer.findMany({
    where: { deletedAt: null, status: 'approved' },
    include: { _count: { select: { events: true } } },
    orderBy: { followerCount: 'desc' }
  });
  return rows.map(toMockOrganizer);
}

export async function getOrganizerBySlug(
  slug: string
): Promise<MockOrganizer | undefined> {
  if (!isDatabaseConfigured()) return getMockOrganizerBySlug(slug);
  await ensureDbConnection();
  const row = await prisma.organizer.findFirst({
    where: { slug, deletedAt: null },
    include: { _count: { select: { events: true } } }
  });
  return row ? toMockOrganizer(row) : undefined;
}
