import type { MockEvent } from '@/lib/data/mock-events';
import { resolveCategoryImage } from '@/lib/data/category-images';
import { getExternalPlatformLabel } from '@/lib/events/ticket-url';
import { parsePerformersFromSeo } from '@/lib/organizator/event-metadata';
import { parseEventMediaAssets } from '@/lib/config/image-dimensions';
import { isEventPubliclySoldOut } from '@/lib/events/sold-out';

function resolveCoverImage(coverImage: string, categorySlug: string): string {
  const trimmed = coverImage?.trim() ?? '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return resolveCategoryImage(categorySlug);
}

function parseFavoriteCount(stats: unknown): number {
  if (!stats || typeof stats !== 'object' || !('favorites' in stats)) return 0;
  const value = Number((stats as { favorites: unknown }).favorites);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

const eventInclude = {
  organizer: true,
  venue: true,
  city: true,
  category: true,
  ticketTypes: {
    where: { deletedAt: null },
    orderBy: { price: 'asc' as const }
  }
} as const;

/**
 * Public “başlangıç fiyatı”: ücretli etkinlikte price=0 (davetiye) ve
 * paused/inactive türler hariç; satıştaki en düşük ücretli bilet.
 */
export function resolvePublicStartingPrice(event: {
  isFree: boolean;
  basePrice: number;
  ticketTypes: Array<{ price: number; status?: string | null }>;
}): number {
  if (event.isFree) return 0;

  const activePaid = event.ticketTypes
    .filter((t) => t.price > 0 && (t.status == null || t.status === 'active'))
    .map((t) => t.price);
  if (activePaid.length > 0) return Math.min(...activePaid);

  const anyPaid = event.ticketTypes
    .filter((t) => t.price > 0)
    .map((t) => t.price);
  if (anyPaid.length > 0) return Math.min(...anyPaid);

  return event.basePrice > 0 ? event.basePrice : 0;
}

export type EventWithRelations = {
  id: string;
  slug: string;
  title: string;
  description: string;
  shortDescription: string | null;
  coverImage: string;
  gallery: string[];
  startDate: Date;
  endDate: Date;
  eventType: string;
  isOnline: boolean;
  isFeatured: boolean;
  isTrending: boolean;
  isFree: boolean;
  discountPercent: number | null;
  basePrice: number;
  currency: string;
  attendees: number;
  capacity: number;
  tags: string[];
  organizer: { name: string; slug: string };
  venue: { name: string; address: string } | null;
  city: { name: string; slug: string };
  category: { name: string; slug: string };
  ticketTypes: Array<{
    price: number;
    status?: string | null;
    sold?: number | null;
    capacity?: number | null;
  }>;
  listingType?: string;
  externalPlatform?: string | null;
  externalUrl?: string | null;
  status?: string;
  rules?: string;
  stats?: unknown;
  seo?: unknown;
  mediaAssets?: unknown;
};

export function toMockEvent(event: EventWithRelations): MockEvent {
  const minPrice = resolvePublicStartingPrice(event);

  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    description: event.description,
    shortDescription: event.shortDescription || event.description.slice(0, 120),
    coverImage: resolveCoverImage(event.coverImage, event.category.slug),
    gallery: event.gallery,
    category: event.category.name,
    categorySlug: event.category.slug,
    eventType: event.eventType as MockEvent['eventType'],
    city: event.city.name,
    citySlug: event.city.slug,
    venue: event.venue?.name || (event.isOnline ? 'Online' : ''),
    address: event.venue?.address || '',
    organizer:
      event.listingType === 'external'
        ? getExternalPlatformLabel(event.externalPlatform) ?? event.organizer.name
        : event.organizer.name,
    organizerSlug: event.organizer.slug,
    startDate: event.startDate.toISOString(),
    endDate: event.endDate.toISOString(),
    price: minPrice,
    currency: event.currency,
    isFree: event.isFree,
    isFeatured: event.isFeatured,
    isTrending: event.isTrending,
    isOnline: event.isOnline,
    discountPercent: event.discountPercent ?? undefined,
    attendees: event.attendees,
    capacity: event.capacity,
    tags: event.tags,
    favoriteCount: parseFavoriteCount(event.stats),
    listingType: (event.listingType as MockEvent['listingType']) || 'internal',
    isSoldOut: isEventPubliclySoldOut(event),
    externalPlatform: event.externalPlatform ?? undefined,
    externalUrl: event.externalUrl ?? undefined,
    status: event.status as MockEvent['status'],
    rules: event.rules?.trim() || undefined,
    performers: (() => {
      const list = parsePerformersFromSeo(event.seo);
      return list.length > 0 ? list : undefined;
    })(),
    venueMapUrl: (() => {
      if (!event.seo || typeof event.seo !== 'object' || Array.isArray(event.seo)) return undefined;
      const url = (event.seo as { venueMapUrl?: unknown }).venueMapUrl;
      return typeof url === 'string' && url.trim() ? url.trim() : undefined;
    })(),
    scheduleHistory: parseScheduleHistory(event.seo),
    mediaAssets: parseEventMediaAssets(event.mediaAssets)
  };
}

function parseScheduleHistory(seo: unknown): MockEvent['scheduleHistory'] {
  if (!seo || typeof seo !== 'object' || Array.isArray(seo)) return undefined;
  const raw = (seo as { scheduleHistory?: unknown }).scheduleHistory;
  if (!Array.isArray(raw)) return undefined;
  const list = raw.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const { fromStart, toStart, changedAt } = item as Record<string, unknown>;
    if (typeof fromStart !== 'string' || typeof toStart !== 'string' || typeof changedAt !== 'string') {
      return [];
    }
    return [{ fromStart, toStart, changedAt }];
  });
  return list.length > 0 ? list : undefined;
}

export { eventInclude };
