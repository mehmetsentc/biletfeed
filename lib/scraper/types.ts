import type { ExternalPlatform, EventType } from '@prisma/client';

import type { LocationEvidence, LocationStatus } from '@/lib/discovery/location';

export interface ScrapedEventRaw {
  platform: ExternalPlatform;
  externalId: string;
  externalUrl: string;
  title: string;
  description: string;
  shortDescription?: string;
  coverImage: string;
  gallery?: string[];
  citySlug: string;
  cityName: string;
  venue?: string;
  address?: string;
  categorySlug: string;
  eventType: EventType;
  startDate: Date;
  endDate: Date;
  price: number;
  isFree: boolean;
  isOnline?: boolean;
  tags?: string[];
  /** GÖREV 06.2: konum kanıtı ve kararı (yoksa citySlug '' = bilinmiyor) */
  locationEvidence?: LocationEvidence[];
  locationStatus?: LocationStatus;
  locationReason?: string;
  locationCandidates?: string[];
  /** Fiyat kaynakta okunamadıysa false (price 0 "ücretsiz" demek değildir) */
  priceKnown?: boolean;
  /** Seans ayrımı için kaynak oturum kimliği (varsa) */
  sessionId?: string;
}

/**
 * Yapılandırılmış tarama sağlığı (GÖREV 06.2). Güncellik (freshness) kararı
 * metin hata listesine değil bu alana dayanır: tarama eksiksiz değilse
 * kaynakta görünmeyen etkinlikler için hiçbir işlem yapılmaz.
 */
export interface ScrapeCompleteness {
  listingPlanned: number;
  listingOk: number;
  listingFailed: number;
  detailPlanned: number;
  detailOk: number;
  /** Detay okunamadı, liste verisiyle yetinildi */
  detailFallback: number;
  /** maxDetails / sayfa sınırı nedeniyle işlenmeyen kayıt var mı */
  truncated: boolean;
  /** Tüm liste sayfaları başarıyla işlendi ve kesilme yok */
  complete: boolean;
  /** Kaynakta görülen tüm dış kimlikler (detay alınamasa bile) */
  seenExternalIds?: string[];
}

export interface ScraperResult {
  platform: ExternalPlatform;
  events: ScrapedEventRaw[];
  /** Hatalar + bilgi satırları (geriye uyumluluk için metin) */
  errors: string[];
  completeness?: ScrapeCompleteness;
}

export interface ScraperAdapter {
  platform: ExternalPlatform;
  label: string;
  scrapeNewEvents: () => Promise<ScraperResult>;
}

export const PLATFORM_LABELS: Record<ExternalPlatform, string> = {
  BILETIX: 'Biletix',
  BUBILET: 'Bubilet',
  BILETINO: 'Biletino',
  BILETIMO: 'Biletimo',
  PASSO: 'Passo',
  GECCE: 'Gecce.com'
};

/** Düşük sayı = yüksek öncelik (aynı etkinlik birden fazla kaynaktaysa) */
export const PLATFORM_PRIORITY: Record<ExternalPlatform, number> = {
  BILETIX: 1,
  PASSO: 2,
  BUBILET: 3,
  BILETINO: 4,
  BILETIMO: 5,
  GECCE: 6
};

export const SCRAPER_USER_AGENT =
  'BiletFeedBot/1.0 (+https://biletfeed.com; event-aggregator)';
