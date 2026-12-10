import { describe, expect, it } from 'vitest';
import { getEventTicketCta } from './event-ticket-cta';

const now = new Date('2026-12-10T12:00:00Z');
const base = {
  startDate: '2026-12-20T18:00:00Z',
  endDate: '2026-12-20T21:00:00Z',
  status: 'published' as const,
  isSoldOut: false,
  isFree: false,
  price: 250,
  discountPercent: undefined,
  listingType: 'internal' as const,
  externalUrl: undefined,
  externalPlatform: undefined
};

describe('getEventTicketCta', () => {
  it('satıştaki etkinlik: satın al + başlangıç fiyatı', () => {
    const c = getEventTicketCta(base, true, now);
    expect(c.kind).toBe('buy');
    expect(c.priceCaption).toBe('Başlangıç fiyatı');
    expect(c.priceLabel).toMatch(/250/);
  });

  it('tükenmiş etkinlikte satın alma düğmesi yok', () => {
    const c = getEventTicketCta({ ...base, isSoldOut: true }, true, now);
    expect(c).toMatchObject({ kind: 'disabled', disabledLabel: 'Tükendi' });
  });

  it('iptal ve geçmiş etkinlik kendi durum etiketini gösterir', () => {
    expect(getEventTicketCta({ ...base, status: 'cancelled' as never }, false, now)).toMatchObject({
      kind: 'disabled',
      disabledLabel: 'İptal edildi'
    });
    expect(
      getEventTicketCta(
        { ...base, startDate: '2026-12-01T18:00:00Z', endDate: '2026-12-01T21:00:00Z' },
        false,
        now
      )
    ).toMatchObject({ kind: 'disabled', disabledLabel: 'Sona erdi' });
  });

  it('fiyatı bilinmeyen ücretli etkinlik "Ücretsiz" görünmez', () => {
    const c = getEventTicketCta({ ...base, price: 0 }, true, now);
    expect(c.priceLabel).toBeNull();
    expect(c.priceCaption).toBeNull();
  });

  it('ücretsiz etkinlikte "Başlangıç" ön eki yok', () => {
    const c = getEventTicketCta({ ...base, isFree: true, price: 0 }, true, now);
    expect(c.priceLabel).toBe('Ücretsiz');
    expect(c.priceCaption).toBe('Fiyat');
  });

  it('önizleme / satışa kapalı etkinlik', () => {
    expect(getEventTicketCta(base, false, now)).toMatchObject({
      kind: 'disabled',
      disabledLabel: 'Satış kapalı'
    });
  });

  it('dış platform etkinliği dış bağlantı türü döner', () => {
    const c = getEventTicketCta(
      { ...base, listingType: 'external' as never, externalUrl: 'https://example.com/e' },
      true,
      now
    );
    expect(c.kind).toBe('external');
  });
});
