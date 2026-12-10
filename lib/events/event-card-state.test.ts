import { describe, expect, it } from 'vitest';
import { getEventCardState } from './event-card-state';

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

describe('getEventCardState', () => {
  it('satıştaki dahili etkinlik: bilet al + başlangıç fiyatı', () => {
    const s = getEventCardState(base, now);
    expect(s.availability).toBe('on_sale');
    expect(s.actionLabel).toBe('Bilet al');
    expect(s.priceIsStartingFrom).toBe(true);
    expect(s.priceLabel).toMatch(/250/);
    expect(s.statusLabel).toBeNull();
  });

  it('iptal edilmiş etkinlik satış eylemi göstermez', () => {
    const s = getEventCardState({ ...base, status: 'cancelled', discountPercent: 20 }, now);
    expect(s.availability).toBe('cancelled');
    expect(s.actionLabel).not.toMatch(/bilet/i);
    expect(s.discountPercent).toBeNull();
  });

  it('bitiş tarihi geçmiş etkinlik: sona erdi', () => {
    const s = getEventCardState(
      { ...base, startDate: '2026-12-01T18:00:00Z', endDate: '2026-12-01T21:00:00Z' },
      now
    );
    expect(s.availability).toBe('ended');
  });

  it('başlamış ama bitmemiş etkinlik hâlâ satışta sayılır', () => {
    const s = getEventCardState(
      { ...base, startDate: '2026-12-10T10:00:00Z', endDate: '2026-12-10T22:00:00Z' },
      now
    );
    expect(s.availability).toBe('on_sale');
  });

  it('completed durumu tarihten bağımsız sona erdi', () => {
    expect(getEventCardState({ ...base, status: 'completed' }, now).availability).toBe('ended');
  });

  it('tükenen etkinlik: tükendi, indirim gösterilmez', () => {
    const s = getEventCardState({ ...base, isSoldOut: true, discountPercent: 15 }, now);
    expect(s.availability).toBe('sold_out');
    expect(s.statusLabel).toBe('Tükendi');
    expect(s.discountPercent).toBeNull();
  });

  it('dış platform etkinliği kaynak adını belirtir', () => {
    const s = getEventCardState(
      { ...base, listingType: 'external', externalUrl: 'https://example.com/e', externalPlatform: 'bubilet' },
      now
    );
    expect(s.availability).toBe('external');
    expect(s.statusLabel).toMatch(/üzerinden|Harici/);
  });

  it('ücretli ama fiyatı bilinmeyen etkinlik "Ücretsiz" görünmez', () => {
    const s = getEventCardState({ ...base, price: 0 }, now);
    expect(s.priceLabel).toBeNull();
    expect(s.priceIsStartingFrom).toBe(false);
  });

  it('ücretsiz etkinlik', () => {
    const s = getEventCardState({ ...base, isFree: true, price: 0 }, now);
    expect(s.priceLabel).toBe('Ücretsiz');
    expect(s.actionLabel).toBe('Kayıt ol');
  });

  it('gerçek indirim yalnızca satıştayken', () => {
    expect(getEventCardState({ ...base, discountPercent: 10 }, now).discountPercent).toBe(10);
  });
});
