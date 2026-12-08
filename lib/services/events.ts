import { isListable, notEndedWhere } from '@/lib/discovery/event-timing';
import { getSourceByPlatform, publishGate, SOURCE_REGISTRY } from '@/lib/discovery/sources';
import type { ExternalPlatform } from '@prisma/client';
import { prisma, isDatabaseConfigured, ensureDbConnection } from '@/lib/db/prisma';
import type { Prisma, EventStatus } from '@prisma/client';
import {
  categories as mockCategories,
  cities as mockCities,
  type MockEvent
} from '@/lib/data/mock-events';
import { resolveCategoryImage } from '@/lib/data/category-images';
import { sortCategoriesByDisplayOrder } from '@/lib/categories/sort';
import { eventInclude, toMockEvent, type EventWithRelations } from '@/lib/mappers/event';
import { mapCategory } from '@/lib/scraper/normalize';
import {
  isUpcomingEvent,
  upcomingStartFilter as buildUpcomingStartFilter
} from '@/lib/events/upcoming';
import { excludeSoldOutHomeEvents } from '@/lib/events/sold-out';

export { isUpcomingEvent, upcomingStartFilter } from '@/lib/events/upcoming';

/** Başlık açıkça başka kategoriye işaret ediyorsa yanlış DB kaydını filtrele */
function eventMatchesCategorySlug(
  event: { title: string; description: string; categorySlug: string },
  categorySlug: string
): boolean {
  const fromTitle = mapCategory(event.title, event.description);
  // Varsayılan ('diger') değilse başlığın belirlediği kategoriyi kullan
  if (fromTitle.categorySlug !== 'diger') {
    return fromTitle.categorySlug === categorySlug;
  }
  // Başlıktan belirlenemedi — DB'deki kategoriye güven
  return event.categorySlug === categorySlug;
}

export const publishedFilter = {
  status: 'published' as const,
  deletedAt: null
};

/** Dış platform kamuya açılabilir mi (kaynak yayın kapısı) */
export function isExternalPlatformPublishable(platform: ExternalPlatform | string | null | undefined): boolean {
  if (!platform) return false;
  return publishGate(getSourceByPlatform(platform as ExternalPlatform)).runnable;
}

export function buildUpcomingFilter(now = new Date()) {
  return {
    ...publishedFilter,
    ...buildUpcomingStartFilter(now)
  };
}

/** Yayın kapısı açık dış platformlar (kod içi kaynak kaydından; env izin değildir) */
export function publishableExternalPlatforms(): ExternalPlatform[] {
  return SOURCE_REGISTRY.filter((d) => d.platform && publishGate(d).runnable).map((d) => d.platform as ExternalPlatform);
}

/**
 * Kamu listeleri (GÖREV 06.3): dahili yaklaşan etkinlikler + yayın kapısı açık
 * kaynaklardan bitmemiş (devam eden dahil) dış etkinlikler. Onaylı kaynak yoksa
 * sorgu eskisiyle aynıdır (yalnız dahili).
 */
export function buildPublicListingFilter(now = new Date()): Prisma.EventWhereInput {
  const platforms = publishableExternalPlatforms();
  if (platforms.length === 0) return buildInternalPublicFilter(now);
  return {
    ...publishedFilter,
    OR: [
      { listingType: 'internal', ...buildUpcomingStartFilter(now) },
      { listingType: 'external', externalPlatform: { in: platforms }, ...notEndedWhere(now) }
    ]
  };
}

export function buildInternalPublicFilter(now = new Date()) {
  return {
    ...buildUpcomingFilter(now),
    listingType: 'internal' as const
  };
}

/** @deprecated Her sorguda buildUpcomingFilter() kullanın — bu sabit zamanı dondurur. */
export const upcomingFilter = buildUpcomingFilter();

/** @deprecated Her sorguda buildInternalPublicFilter() kullanın. */
export const internalPublicFilter = buildInternalPublicFilter();

export const internalPublishedFilter = {
  ...publishedFilter,
  listingType: 'internal' as const
};

async function fetchPublishedEvents(
  where?: Prisma.EventWhereInput,
  options?: { upcomingOnly?: boolean; take?: number }
) {
  if (!isDatabaseConfigured()) return [];
  await ensureDbConnection();
  const now = new Date();
  const baseWhere =
    options?.upcomingOnly !== false
      ? buildPublicListingFilter(now)
      : internalPublishedFilter;
  const take = options?.take ?? 120;
  const events = await prisma.event.findMany({
    where: { AND: [baseWhere, where ?? {}] },
    include: eventInclude,
    orderBy: { startDate: 'asc' },
    take
  });
  return events
    .map(toMockEvent)
    .filter((event) =>
      event.listingType === 'external'
        ? isListable(new Date(event.startDate), new Date(event.endDate), now)
        : isUpcomingEvent(event, now)
    );
}

export async function getAllEvents(): Promise<MockEvent[]> {
  return fetchPublishedEvents(undefined, { take: 400 });
}

export async function getRelatedEvents(
  categorySlug: string,
  excludeId: string,
  take = 3
): Promise<MockEvent[]> {
  return fetchPublishedEvents(
    { category: { slug: categorySlug }, id: { not: excludeId } },
    { take }
  );
}

export async function getEventsByVenueId(
  venueId: string,
  take = 48
): Promise<MockEvent[]> {
  return fetchPublishedEvents({ venueId }, { take });
}

export async function getEventBySlug(
  slug: string
): Promise<MockEvent | undefined> {
  if (!isDatabaseConfigured()) return undefined;
  await ensureDbConnection();
  const now = new Date();
  const event = await prisma.event.findFirst({
    where: { slug, ...buildInternalPublicFilter(now) },
    include: eventInclude
  });
  return event ? toMockEvent(event) : undefined;
}

export async function getFeaturedEvents(): Promise<MockEvent[]> {
  return fetchPublishedEvents({ isFeatured: true }, { take: 24 });
}

export async function getTrendingEvents(): Promise<MockEvent[]> {
  return fetchPublishedEvents({ isTrending: true }, { take: 24 });
}

export async function getDiscountedEvents(): Promise<MockEvent[]> {
  return fetchPublishedEvents({ discountPercent: { gt: 0 } }, { take: 48 });
}

export async function getOnlineEvents(): Promise<MockEvent[]> {
  return fetchPublishedEvents(
    {
      OR: [{ isOnline: true }, { category: { slug: 'online' } }]
    },
    { take: 24 }
  );
}

export async function getEventsByCategory(
  categorySlug: string,
  citySlug?: string
): Promise<MockEvent[]> {
  const where: Prisma.EventWhereInput = { category: { slug: categorySlug } };
  if (citySlug) where.city = { slug: citySlug };
  // DB kategori kaydı esas alınır — text-matching post-filtresi hatalı sonuç veriyordu
  return fetchPublishedEvents(where);
}

export interface CategoryStrip {
  slug: string;
  name: string;
  emoji: string;
  events: MockEvent[];
}

const HOMEPAGE_CATEGORIES = [
  { slug: 'muzik', name: 'Konser', emoji: '🎵' },
  { slug: 'tiyatro', name: 'Tiyatro', emoji: '🎭' },
  { slug: 'festival', name: 'Festival', emoji: '🎪' },
  { slug: 'spor', name: 'Spor', emoji: '⚽' },
  { slug: 'sanat', name: 'Sanat & Sergi', emoji: '🎨' },
  { slug: 'komedi', name: 'Stand-up & Komedi', emoji: '😄' },
];

export async function getHomepageCategoryStrips(
  citySlug?: string
): Promise<CategoryStrip[]> {
  if (!isDatabaseConfigured()) return [];
  await ensureDbConnection();

  const now = new Date();
  const where: Prisma.EventWhereInput = {
    ...buildInternalPublicFilter(now),
    category: { slug: { in: HOMEPAGE_CATEGORIES.map((c) => c.slug) } },
    ...(citySlug ? { city: { slug: citySlug } } : {})
  };

  const events = await prisma.event.findMany({
    where,
    include: eventInclude,
    orderBy: { startDate: 'asc' },
    take: 200
  });

  const mapped = excludeSoldOutHomeEvents(
    events.map(toMockEvent).filter((event) => isUpcomingEvent(event, now))
  );
  const bySlug = new Map<string, MockEvent[]>();
  for (const cat of HOMEPAGE_CATEGORIES) bySlug.set(cat.slug, []);
  for (const ev of mapped) {
    bySlug.get(ev.categorySlug)?.push(ev);
  }

  return HOMEPAGE_CATEGORIES
    .map((cat) => ({ ...cat, events: (bySlug.get(cat.slug) ?? []).slice(0, 8) }))
    .filter((strip) => strip.events.length >= 2);
}

export async function getEventsByCity(citySlug: string): Promise<MockEvent[]> {
  return fetchPublishedEvents({ city: { slug: citySlug } }, { take: 80 });
}

export async function getEventsByOrganizer(
  organizerSlug: string
): Promise<MockEvent[]> {
  return fetchPublishedEvents({ organizer: { slug: organizerSlug } });
}

export async function getEventsByOrganizerForProfile(
  organizerSlug: string,
  viewerUserId?: string | null
): Promise<{ events: MockEvent[]; isOwner: boolean }> {
  if (!isDatabaseConfigured()) {
    return { events: [], isOwner: false };
  }
  await ensureDbConnection();

  const organizer = await prisma.organizer.findFirst({
    where: { slug: organizerSlug, deletedAt: null },
    select: { id: true, owner: { select: { firebaseUid: true } } }
  });
  if (!organizer) {
    return { events: [], isOwner: false };
  }

  const isOwner = Boolean(
    viewerUserId && viewerUserId === organizer.owner.firebaseUid
  );
  const ownerStatuses: EventStatus[] = ['draft', 'pending', 'published'];
  const statusFilter: EventStatus | Prisma.EnumEventStatusFilter = isOwner
    ? { in: ownerStatuses }
    : 'published';

  const now = new Date();
  const events = await prisma.event.findMany({
    where: {
      organizerId: organizer.id,
      deletedAt: null,
      status: statusFilter,
      listingType: 'internal',
      ...(isOwner ? {} : buildUpcomingStartFilter(now))
    },
    include: eventInclude,
    orderBy: { startDate: 'desc' },
    take: isOwner ? 80 : 48
  });

  return { events: events.map((event) => toMockEvent(event as EventWithRelations)), isOwner };
}

export type EventViewerResult = {
  event: MockEvent;
  isPreview: boolean;
  previewKind: 'draft' | 'pending' | null;
};

export async function getEventBySlugForViewer(
  slug: string,
  viewerUserId?: string | null
): Promise<EventViewerResult | undefined> {
  if (!isDatabaseConfigured()) return undefined;
  await ensureDbConnection();

  const event = await prisma.event.findFirst({
    where: { slug, deletedAt: null },
    include: {
      ...eventInclude,
      organizer: { select: { owner: { select: { firebaseUid: true } }, name: true, slug: true } }
    }
  });
  if (!event) return undefined;

  const isOwner = Boolean(
    viewerUserId && viewerUserId === event.organizer.owner.firebaseUid
  );

  let isAdminViewer = false;
  if (viewerUserId && !isOwner) {
    const viewer = await prisma.user.findFirst({
      where: { firebaseUid: viewerUserId, deletedAt: null },
      select: { role: true }
    });
    isAdminViewer =
      viewer?.role === 'ROLE_ADMIN' || viewer?.role === 'ROLE_SUPER_ADMIN';
  }

  const canPreviewUnpublished =
    isOwner || isAdminViewer;

  if (
    (event.status === 'published' || event.status === 'completed') &&
    event.listingType === 'internal'
  ) {
    return {
      event: toMockEvent(event),
      isPreview: false,
      previewKind: null
    };
  }

  // GÖREV 06.3: dış kaynaklı etkinlik yalnız kaynağın yayın kapısı (izin +
  // yayın izni + kullanıcı onayı) açıksa ve etkinlik bitmemişse kamuya görünür.
  if (
    event.status === 'published' &&
    event.listingType === 'external' &&
    isExternalPlatformPublishable(event.externalPlatform) &&
    isListable(event.startDate, event.endDate)
  ) {
    return { event: toMockEvent(event), isPreview: false, previewKind: null };
  }

  if (
    canPreviewUnpublished &&
    event.listingType === 'internal' &&
    (event.status === 'draft' || event.status === 'pending')
  ) {
    return {
      event: toMockEvent(event),
      isPreview: true,
      previewKind: event.status
    };
  }

  return undefined;
}

export async function getCategories() {
  if (!isDatabaseConfigured()) {
    return sortCategoriesByDisplayOrder(mockCategories).filter((c) => c.count > 0);
  }
  await ensureDbConnection();
  const rows = await prisma.category.findMany({
    where: { deletedAt: null },
    orderBy: { name: 'asc' }
  });
  const now = new Date();
  const publicFilter = buildInternalPublicFilter(now);
  const counts = await prisma.event.groupBy({
    by: ['categoryId'],
    where: publicFilter,
    _count: true
  });
  const countMap = new Map(counts.map((c) => [c.categoryId, c._count]));
  return sortCategoriesByDisplayOrder(
    rows.map((c) => ({
      slug: c.slug,
      name: c.name,
      icon: c.icon || '',
      count: countMap.get(c.id) ?? 0,
      image: resolveCategoryImage(c.slug, c.image)
    }))
  ).filter((c) => c.count > 0);
}

export async function getCities() {
  if (!isDatabaseConfigured()) return mockCities;
  await ensureDbConnection();
  const rows = await prisma.city.findMany({
    where: { deletedAt: null },
    orderBy: { name: 'asc' }
  });
  const now = new Date();
  const publicFilter = buildInternalPublicFilter(now);
  const counts = await prisma.event.groupBy({
    by: ['cityId'],
    where: publicFilter,
    _count: true
  });
  const countMap = new Map(counts.map((c) => [c.cityId, c._count]));
  return rows.map((c) => ({
    slug: c.slug,
    name: c.name,
    image: c.image || '',
    count: countMap.get(c.id) ?? 0
  }));
}

export async function getCitiesWithEvents() {
  const cities = await getCities();
  const withEvents = cities
    .filter((city) => city.count > 0)
    .sort((a, b) => b.count - a.count);
  return withEvents.length > 0 ? withEvents : cities;
}

/** @deprecated Yakın şehir doldurması kaldırıldı — getEventsByCity kullanın */
export async function getEventsByCityAndNearby(citySlug: string): Promise<MockEvent[]> {
  return getEventsByCity(citySlug);
}

export async function getFavoriteEvents(userId: string): Promise<MockEvent[]> {
  if (!isDatabaseConfigured()) return [];
  await ensureDbConnection();
  const now = new Date();
  const favorites = await prisma.favorite.findMany({
    where: {
      userId,
      event: { deletedAt: null, status: 'published', startDate: { gte: now } }
    },
    include: { event: { include: eventInclude } },
    take: 100
  });
  return favorites.map((f) => toMockEvent(f.event));
}
