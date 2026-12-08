import { checkExternalTicketUrl } from '@/lib/discovery/safe-url';
import { PLATFORM_LABELS } from '@/lib/scraper/types';
import type { ExternalPlatform } from '@prisma/client';

/**
 * Etkinlik eylem düğmesi (GÖREV 06.3) — tek karar noktası, saf fonksiyon.
 *
 * Kurallar:
 * - Link UYDURULMAZ: dış link yalnız güvenli link kontrolünden (platform alan adı,
 *   https, kimlik bilgisi / açık yönlendirme yok) geçerse kullanılır.
 * - Dış etkinlikte BiletFeed ödeme ALMAZ; satış kaynağın sitesinde olur (notice).
 * - Satılabilir bilet tipi olmayan dahili etkinlik "Bilet Al" göstermez.
 * - Kaynağın etkinlik sayfası yalnız kaynak kaydında URL kalıbı doğrulanmışsa
 *   ("Resmî Etkinlik Sayfası") gösterilir.
 */

export type EventCtaKind = 'buy' | 'free' | 'reservation' | 'official' | 'info';

export const EVENT_CTA_LABELS: Record<EventCtaKind, string> = {
  buy: 'Bilet Al',
  free: 'Ücretsiz Etkinlik',
  reservation: 'Rezervasyon Yap',
  official: 'Resmî Etkinlik Sayfası',
  info: 'Etkinliği İncele'
};

export interface EventCtaInput {
  slug: string;
  listingType?: 'internal' | 'external';
  isFree: boolean;
  tags?: string[];
  externalPlatform?: string | null;
  /** Dış etkinlikte satış/rezervasyon linki (Event.externalUrl) */
  externalUrl?: string | null;
  /** Dahili etkinlikte aktif bilet tipi var mı (yoksa satış yok) */
  hasSellableTickets?: boolean;
  /** Kaynağın doğrulanmış etkinlik sayfası (yalnız eventPageVerified kaynaklar) */
  officialPageUrl?: string | null;
}

export interface EventCta {
  kind: EventCtaKind;
  label: string;
  /** null → tıklanabilir hedef yok (bilgi rozeti) */
  href: string | null;
  /** Hedef BiletFeed dışında mı (yeni sekme, rel=nofollow) */
  external: boolean;
  /** Kullanıcıya kısa açıklama (ödeme kimde, bilet gerekip gerekmediği) */
  notice: string | null;
}

export const RESERVATION_TAG = 'rezervasyon-gerekli';

function platformLabel(p?: string | null): string {
  return (p && PLATFORM_LABELS[p as ExternalPlatform]) || 'kaynak site';
}

export function resolveEventCta(e: EventCtaInput): EventCta {
  const tags = e.tags ?? [];
  const reservation = tags.includes(RESERVATION_TAG);

  if (e.listingType !== 'external') {
    if (e.hasSellableTickets !== false) {
      return {
        kind: e.isFree ? 'free' : 'buy',
        label: e.isFree ? EVENT_CTA_LABELS.free : EVENT_CTA_LABELS.buy,
        href: `/etkinlik/${e.slug}/bilet`,
        external: false,
        notice: null
      };
    }
    return e.isFree
      ? { kind: 'free', label: EVENT_CTA_LABELS.free, href: null, external: false, notice: 'Bu etkinlik için bilet gerekmiyor.' }
      : { kind: 'info', label: EVENT_CTA_LABELS.info, href: null, external: false, notice: 'Bu etkinlik için şu an satışta bilet yok.' };
  }

  const platform = platformLabel(e.externalPlatform);
  const link = checkExternalTicketUrl(e.externalUrl ?? '', e.externalPlatform ?? undefined).url;
  const official = e.officialPageUrl ? checkExternalTicketUrl(e.officialPageUrl, e.externalPlatform ?? undefined).url : null;

  if (link && reservation) {
    return { kind: 'reservation', label: EVENT_CTA_LABELS.reservation, href: link, external: true, notice: `Rezervasyon ${platform} üzerinden yapılır.` };
  }
  if (link && !e.isFree) {
    return { kind: 'buy', label: EVENT_CTA_LABELS.buy, href: link, external: true, notice: `Bilet satışı ${platform} tarafından yapılır; BiletFeed ödeme almaz.` };
  }
  if (e.isFree) {
    return {
      kind: 'free',
      label: EVENT_CTA_LABELS.free,
      href: link ?? official,
      external: Boolean(link ?? official),
      notice: reservation ? 'Ücretsizdir; katılım için rezervasyon gerekebilir — ayrıntılar kaynakta.' : 'Ücretsiz etkinlik.'
    };
  }
  if (official) {
    return { kind: 'official', label: EVENT_CTA_LABELS.official, href: official, external: true, notice: `Ayrıntılar ve katılım bilgisi ${platform} sayfasında.` };
  }
  return { kind: 'info', label: EVENT_CTA_LABELS.info, href: null, external: false, notice: 'Fiyat ve katılım bilgisi kaynakta belirtilmemiş.' };
}
