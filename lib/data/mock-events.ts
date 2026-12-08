import type { EventType } from '@/types';
import { CATEGORY_IMAGES } from '@/lib/data/category-images';
import {
  formatTurkeyDate,
  formatTurkeyDateLong,
  formatTurkeyEventDate,
  formatTurkeyTime,
  formatTurkeyTimeRange
} from '@/lib/datetime/istanbul';

import type { EventStatus } from '@prisma/client';

export interface MockEvent {
  id: string;
  slug: string;
  title: string;
  description: string;
  shortDescription: string;
  coverImage: string;
  gallery: string[];
  category: string;
  categorySlug: string;
  eventType: EventType;
  city: string;
  citySlug: string;
  venue: string;
  address: string;
  organizer: string;
  organizerSlug: string;
  startDate: string;
  endDate: string;
  price: number;
  currency: string;
  isFree: boolean;
  isFeatured: boolean;
  isTrending: boolean;
  isOnline?: boolean;
  discountPercent?: number;
  attendees: number;
  capacity: number;
  tags: string[];
  /** Oluşturulma zamanı (ISO) — "Yeni Eklenenler" ön ayarı */
  createdAt?: string;
  favoriteCount?: number;
  /** internal = BiletFeed checkout, external = kaynak siteye yönlendir */
  listingType?: 'internal' | 'external';
  /** Kamuya satılacak bilet kalmadı (ana sayfada gizlenir) */
  isSoldOut?: boolean;
  /** Dahili etkinlikte aktif (satılabilir) bilet tipi var mı — yoksa "Bilet Al" gösterilmez */
  hasSellableTickets?: boolean;
  externalPlatform?: string;
  externalUrl?: string;
  /** Dahili etkinliklerde onay akışı durumu — profil/önizleme için */
  status?: EventStatus;
  /** Organizatörün belirlediği etkinlik kuralları */
  rules?: string;
  /** Sanatçı / katılımcı listesi (seo.performers) */
  performers?: Array<{ name: string; type: 'person' | 'group' }>;
  /** Etkinlik haritası / oturma düzeni görseli */
  venueMapUrl?: string;
  /** Sponsor + pazarlama asset URL’leri */
  mediaAssets?: import('@/lib/config/image-dimensions').EventMediaAssets;
}

/** @deprecated Yalnızca geriye dönük import uyumluluğu — boş dizi */
export const mockEvents: MockEvent[] = [];

export const categories = [
  { slug: 'muzik', name: 'Konser', icon: '', count: 124, image: CATEGORY_IMAGES.muzik },
  { slug: 'party', name: 'Party', icon: '', count: 0, image: CATEGORY_IMAGES.party },
  { slug: 'festival', name: 'Festival', icon: '', count: 48, image: CATEGORY_IMAGES.festival },
  { slug: 'tiyatro', name: 'Tiyatro', icon: '', count: 67, image: CATEGORY_IMAGES.tiyatro },
  { slug: 'komedi', name: 'Stand Up', icon: '', count: 35, image: CATEGORY_IMAGES.komedi },
  { slug: 'spor', name: 'Spor', icon: '', count: 89, image: CATEGORY_IMAGES.spor },
  { slug: 'sanat', name: 'Sanat', icon: '', count: 56, image: CATEGORY_IMAGES.sanat },
  { slug: 'cocuk', name: 'Çocuk', icon: '', count: 28, image: CATEGORY_IMAGES.cocuk },
  { slug: 'teknoloji', name: 'Workshop', icon: '', count: 42, image: CATEGORY_IMAGES.teknoloji },
  { slug: 'online', name: 'Online', icon: '', count: 19, image: CATEGORY_IMAGES.online },
  { slug: 'yemek', name: 'Yemek & İçecek', icon: '', count: 0, image: CATEGORY_IMAGES.yemek },
  { slug: 'diger', name: 'Diğer', icon: '', count: 0, image: CATEGORY_IMAGES.muzik }
];

export const cities = [
  { slug: 'istanbul', name: 'İstanbul', image: 'https://images.unsplash.com/photo-1524231757912-21f4fe3a7200?w=600&q=80', count: 0 },
  { slug: 'ankara', name: 'Ankara', image: 'https://images.unsplash.com/photo-1540039155733-5bb30b53aa14?w=600&q=80', count: 0 },
  { slug: 'izmir', name: 'İzmir', image: 'https://images.unsplash.com/photo-1459749411175-04bf5292ceea?w=600&q=80', count: 0 },
  { slug: 'antalya', name: 'Antalya', image: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=600&q=80', count: 0 },
  { slug: 'bursa', name: 'Bursa', image: 'https://images.unsplash.com/photo-1578662996442-48f60103fc96?w=600&q=80', count: 0 },
  { slug: 'eskisehir', name: 'Eskişehir', image: 'https://images.unsplash.com/photo-1512453979798-5ea266f8880c?w=600&q=80', count: 0 }
];

export function formatEventDate(dateStr: string): string {
  return formatTurkeyEventDate(dateStr);
}

export function formatEventTime(dateStr: string): string {
  return formatTurkeyTime(dateStr);
}

export function formatEventDateLong(dateStr: string): string {
  return formatTurkeyDateLong(dateStr);
}

export function formatEventMonthDay(dateStr: string): { month: string; day: string } {
  return {
    month: formatTurkeyDate(dateStr, { month: 'short' }).toUpperCase(),
    day: formatTurkeyDate(dateStr, { day: '2-digit' })
  };
}

export function formatEventDateLine(event: MockEvent): string {
  const datePart = formatTurkeyDate(event.startDate, {
    day: 'numeric',
    month: 'short'
  });
  const location =
    event.isOnline || event.citySlug === 'online'
      ? 'Online'
      : `${event.city}, Türkiye`;
  return `${datePart} | ${location}`;
}

export function formatEventTimeRange(event: MockEvent): string {
  return formatTurkeyTimeRange(event.startDate, event.endDate);
}

/** Dış kaynakta fiyat belirtilmemiş (ücretsiz DEĞİL; uydurulmaz) */
export function isPriceUnknown(event: Pick<MockEvent, 'isFree' | 'tags'>): boolean {
  return !event.isFree && (event.tags ?? []).includes('fiyat-bilinmiyor');
}

export const PRICE_UNKNOWN_LABEL = 'Fiyat kaynakta';

export function formatPrice(event: MockEvent): string {
  if (isPriceUnknown(event)) return PRICE_UNKNOWN_LABEL;
  if (event.isFree || event.price === 0) return 'Ücretsiz';
  return `${event.price} ₺`;
}
