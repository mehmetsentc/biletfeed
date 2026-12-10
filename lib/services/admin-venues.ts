import type { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection, isDatabaseConfigured } from '@/lib/db/prisma';
import { pageWindow } from '@/lib/admin/list-params';

export const VENUE_SORT_VALUES = ['etkinlik', 'ad', 'yeni', 'kapasite'] as const;
export const VENUE_ACTIVITY_VALUES = ['aktif', 'pasif'] as const;

export type VenueListFilters = {
  q?: string;
  cityId?: string;
  activity?: (typeof VENUE_ACTIVITY_VALUES)[number];
  sort?: (typeof VENUE_SORT_VALUES)[number];
  page: number;
};

/**
 * Mekân modelinde ayrı "aktif" alanı yok. Aktiflik, yayında ve bitmemiş
 * etkinliği olup olmamasından türetilir (salt okunur, şema değişmez).
 */
export function buildVenueWhere(f: VenueListFilters, now = new Date()): Prisma.VenueWhereInput {
  const and: Prisma.VenueWhereInput[] = [{ deletedAt: null }];
  if (f.cityId && /^[0-9a-f-]{36}$/i.test(f.cityId)) and.push({ cityId: f.cityId });
  const live: Prisma.EventWhereInput = { deletedAt: null, status: 'published', endDate: { gte: now } };
  if (f.activity === 'aktif') and.push({ events: { some: live } });
  if (f.activity === 'pasif') and.push({ events: { none: live } });
  if (f.q) {
    and.push({
      OR: [
        { name: { contains: f.q, mode: 'insensitive' } },
        { slug: { contains: f.q, mode: 'insensitive' } },
        { address: { contains: f.q, mode: 'insensitive' } }
      ]
    });
  }
  return { AND: and };
}

const ORDER_BY: Record<(typeof VENUE_SORT_VALUES)[number], Prisma.VenueOrderByWithRelationInput> = {
  etkinlik: { eventCount: 'desc' },
  ad: { name: 'asc' },
  yeni: { createdAt: 'desc' },
  kapasite: { capacity: { sort: 'desc', nulls: 'last' } }
};

export async function listAdminVenues(f: VenueListFilters) {
  if (!isDatabaseConfigured()) return { ok: false as const };
  try {
    await ensureDbConnection();
    const now = new Date();
    const where = buildVenueWhere(f, now);
    const [rows, total, cities] = await Promise.all([
      prisma.venue.findMany({
        where,
        orderBy: ORDER_BY[f.sort ?? 'etkinlik'],
        ...pageWindow(f.page),
        select: {
          id: true,
          slug: true,
          name: true,
          address: true,
          image: true,
          capacity: true,
          eventCount: true,
          city: { select: { name: true } },
          organizer: { select: { name: true } },
          _count: { select: { events: { where: { deletedAt: null, status: 'published', endDate: { gte: now } } } } }
        }
      }),
      prisma.venue.count({ where }),
      prisma.city.findMany({
        where: { deletedAt: null, venues: { some: { deletedAt: null } } },
        select: { id: true, name: true },
        orderBy: { name: 'asc' }
      })
    ]);
    return { ok: true as const, rows, total, cities };
  } catch (error) {
    console.error('[admin] listAdminVenues failed:', error);
    return { ok: false as const };
  }
}
