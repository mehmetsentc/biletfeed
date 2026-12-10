import type { MockEvent } from '@/lib/data/mock-events';
import { getEventCardState } from '@/lib/events/event-card-state';

/**
 * Etkinlik detayındaki yapışkan bilet çubuklarının (mobil + tablet) içeriği.
 * Satış durumu kartlarla aynı kaynaktan gelir: tükenmiş etkinlikte "Bilet al",
 * fiyatı bilinmeyen ücretli etkinlikte "Ücretsiz" gösterilmez.
 */
export type EventTicketCta =
  | { kind: 'buy'; priceCaption: string | null; priceLabel: string | null }
  | { kind: 'external'; priceCaption: string | null; priceLabel: string | null }
  | {
      kind: 'disabled';
      priceCaption: string | null;
      priceLabel: string | null;
      disabledLabel: string;
    };

type Input = Parameters<typeof getEventCardState>[0] & Pick<MockEvent, 'status'>;

export function getEventTicketCta(
  event: Input,
  purchasable: boolean,
  now: Date = new Date()
): EventTicketCta {
  const state = getEventCardState(event, now);
  const priceLabel = state.priceLabel;
  const priceCaption = priceLabel
    ? state.priceIsStartingFrom
      ? 'Başlangıç fiyatı'
      : 'Fiyat'
    : null;

  if (state.availability === 'cancelled' || state.availability === 'ended' || state.availability === 'sold_out') {
    return { kind: 'disabled', priceCaption, priceLabel, disabledLabel: state.statusLabel ?? 'Satış kapalı' };
  }
  // Önizleme / taslak / yayında olmayan: satış kapalı (durum etiketi yok)
  if (!purchasable) {
    return { kind: 'disabled', priceCaption, priceLabel, disabledLabel: 'Satış kapalı' };
  }
  if (state.availability === 'external') return { kind: 'external', priceCaption, priceLabel };
  return { kind: 'buy', priceCaption, priceLabel };
}
