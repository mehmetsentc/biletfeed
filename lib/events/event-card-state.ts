import type { MockEvent } from '@/lib/data/mock-events';
import { getExternalPlatformLabel, isExternalListing } from '@/lib/events/ticket-url';

/**
 * Etkinlik kartında gösterilecek satış durumu — yalnızca gerçek alanlardan türetilir
 * (status, tarih, isSoldOut, listingType). Uydurma kontenjan/popülerlik bilgisi üretmez.
 */
export type EventCardAvailability =
  | 'cancelled'
  | 'ended'
  | 'sold_out'
  | 'external'
  | 'on_sale';

export type EventCardState = {
  availability: EventCardAvailability;
  /** Rozet metni; satıştaki dahili etkinlikte null */
  statusLabel: string | null;
  /** Kartın alt satırındaki eylem metni (buton değil — kartın tamamı bağlantı) */
  actionLabel: string;
  /** Fiyat metni; ücretli etkinlikte fiyat bilinmiyorsa null (yanıltıcı "Ücretsiz" yerine) */
  priceLabel: string | null;
  /** "₺'den başlayan" gibi ön ek gösterilsin mi */
  priceIsStartingFrom: boolean;
  /** Gerçek indirim yüzdesi — yalnızca satıştayken */
  discountPercent: number | null;
  /** Dış platform adı (Bubilet vb.) */
  sourceLabel: string | null;
};

const tryFormatter = new Intl.NumberFormat('tr-TR', {
  style: 'currency',
  currency: 'TRY',
  maximumFractionDigits: 2,
  minimumFractionDigits: 0
});

export function formatTry(amount: number): string {
  return tryFormatter.format(amount);
}

type CardEventInput = Pick<
  MockEvent,
  | 'startDate'
  | 'endDate'
  | 'status'
  | 'isSoldOut'
  | 'isFree'
  | 'price'
  | 'discountPercent'
  | 'listingType'
  | 'externalUrl'
  | 'externalPlatform'
>;

function hasEnded(event: CardEventInput, now: Date): boolean {
  if (event.status === 'completed') return true;
  const end = Date.parse(event.endDate || event.startDate);
  return Number.isFinite(end) && end < now.getTime();
}

export function getEventCardState(event: CardEventInput, now: Date = new Date()): EventCardState {
  const external = isExternalListing(event as MockEvent);
  const sourceLabel = external ? getExternalPlatformLabel(event.externalPlatform) : null;

  let priceLabel: string | null;
  if (event.isFree) priceLabel = 'Ücretsiz';
  else if (event.price > 0) priceLabel = formatTry(event.price);
  else priceLabel = null;
  const priceIsStartingFrom = !event.isFree && event.price > 0;

  const base = { priceLabel, priceIsStartingFrom, sourceLabel };

  if (event.status === 'cancelled') {
    return {
      ...base,
      availability: 'cancelled',
      statusLabel: 'İptal edildi',
      actionLabel: 'Ayrıntılar',
      discountPercent: null
    };
  }
  if (hasEnded(event, now)) {
    return {
      ...base,
      availability: 'ended',
      statusLabel: 'Sona erdi',
      actionLabel: 'Ayrıntılar',
      discountPercent: null
    };
  }
  if (external) {
    return {
      ...base,
      availability: 'external',
      statusLabel: sourceLabel ? `${sourceLabel} üzerinden` : 'Harici platform',
      actionLabel: 'İncele',
      discountPercent: null
    };
  }
  if (event.isSoldOut) {
    return {
      ...base,
      availability: 'sold_out',
      statusLabel: 'Tükendi',
      actionLabel: 'Ayrıntılar',
      discountPercent: null
    };
  }
  const pct = event.discountPercent && event.discountPercent > 0 ? event.discountPercent : null;
  return {
    ...base,
    availability: 'on_sale',
    statusLabel: null,
    actionLabel: event.isFree ? 'Kayıt ol' : 'Bilet al',
    discountPercent: pct
  };
}
