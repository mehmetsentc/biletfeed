import type { MockEvent } from '@/lib/data/mock-events';
import { PLATFORM_LABELS } from '@/lib/scraper/types';
import type { ExternalPlatform } from '@prisma/client';
import { checkExternalTicketUrl } from '@/lib/discovery/safe-url';
import { resolveEventCta } from '@/lib/events/cta';

/**
 * Harici etkinliğin doğrulanmış satış bağlantısı (GÖREV 06.2): yalnız https,
 * platformun kendi alan adı, kimlik bilgisi / açık yönlendirme yok.
 * Doğrulanamazsa null — harici etkinlik ASLA BiletFeed ödeme akışına gitmez.
 */
export function getSafeExternalTicketUrl(
  event: Pick<MockEvent, 'listingType' | 'externalUrl' | 'externalPlatform'>
): string | null {
  if (event.listingType !== 'external') return null;
  return checkExternalTicketUrl(event.externalUrl, event.externalPlatform).url;
}

export function getEventTicketUrl(event: MockEvent): string {
  // Hedef yoksa (ücretsiz/bilgi amaçlı, satılabilir bilet yok) etkinlik sayfasında kal
  return resolveEventCta(event).href ?? `/etkinlik/${event.slug}`;
}

export function isExternalListing(event: MockEvent): boolean {
  return event.listingType === 'external';
}

export function getExternalPlatformLabel(
  platform?: string | null
): string | null {
  if (!platform) return null;
  return PLATFORM_LABELS[platform as ExternalPlatform] || platform;
}

/** GÖREV 06.3: etiket CTA çözümleyicisinden (Bilet Al / Ücretsiz Etkinlik / Rezervasyon Yap / …) */
export function getTicketButtonLabel(event: MockEvent): string {
  return resolveEventCta(event).label;
}

export function getTicketButtonShortLabel(event: MockEvent): string {
  return resolveEventCta(event).label;
}
