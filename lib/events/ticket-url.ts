import type { MockEvent } from '@/lib/data/mock-events';
import { PLATFORM_LABELS } from '@/lib/scraper/types';
import type { ExternalPlatform } from '@prisma/client';
import { checkExternalTicketUrl } from '@/lib/discovery/safe-url';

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
  if (event.listingType === 'external') {
    // Harici etkinlik: güvenli satış linki yoksa etkinlik sayfasında kal (ödeme yok)
    return getSafeExternalTicketUrl(event) ?? `/etkinlik/${event.slug}`;
  }
  return `/etkinlik/${event.slug}/bilet`;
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

export function getTicketButtonLabel(event: MockEvent): string {
  if (isExternalListing(event)) {
    return 'Resmi Bilet Sitesine Git';
  }
  return 'Bilet Satın Al';
}

export function getTicketButtonShortLabel(event: MockEvent): string {
  if (isExternalListing(event)) {
    return 'Resmi Site';
  }
  return 'Bilet Al';
}
