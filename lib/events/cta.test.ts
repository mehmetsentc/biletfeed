import { describe, expect, it } from 'vitest';
import { resolveEventCta } from './cta';
import { isPubliclyListable } from './upcoming';
import { formatPrice, isPriceUnknown } from '@/lib/data/mock-events';

const base = { slug: 'x', isFree: false, tags: [] as string[] };

describe('resolveEventCta', () => {
  it('dahili + satılabilir bilet → Bilet Al, BiletFeed checkout', () => {
    expect(resolveEventCta({ ...base, listingType: 'internal', hasSellableTickets: true })).toMatchObject({ kind: 'buy', label: 'Bilet Al', href: '/etkinlik/x/bilet', external: false });
  });
  it('dahili + bilet tipi yok → asla Bilet Al değil, link yok', () => {
    const c = resolveEventCta({ ...base, listingType: 'internal', hasSellableTickets: false });
    expect(c.kind).toBe('info');
    expect(c.label).toBe('Etkinliği İncele');
    expect(c.href).toBeNull();
    expect(resolveEventCta({ ...base, isFree: true, listingType: 'internal', hasSellableTickets: false }).label).toBe('Ücretsiz Etkinlik');
  });
  it('dış + güvenli satış linki → Bilet Al, BiletFeed ödeme almaz', () => {
    const c = resolveEventCta({ ...base, listingType: 'external', externalPlatform: 'IZMIR_ACIK_VERI', externalUrl: 'https://kultursanat.izmir.bel.tr/Etkinlikler/abc' });
    expect(c).toMatchObject({ kind: 'buy', external: true });
    expect(c.notice).toMatch(/BiletFeed ödeme almaz/);
  });
  it('dış + ücretsiz + link yok → Ücretsiz Etkinlik, link uydurulmaz', () => {
    const c = resolveEventCta({ ...base, isFree: true, listingType: 'external', externalPlatform: 'IZMIR_ACIK_VERI', externalUrl: null });
    expect(c).toMatchObject({ kind: 'free', label: 'Ücretsiz Etkinlik', href: null });
  });
  it('dış + rezervasyon etiketi + link → Rezervasyon Yap', () => {
    const c = resolveEventCta({ ...base, isFree: true, tags: ['rezervasyon-gerekli'], listingType: 'external', externalPlatform: 'IZMIR_ACIK_VERI', externalUrl: 'https://kultursanat.izmir.bel.tr/r' });
    expect(c.kind).toBe('reservation');
    expect(c.label).toBe('Rezervasyon Yap');
  });
  it('dış + fiyat bilinmiyor + link yok + doğrulanmış resmî sayfa → Resmî Etkinlik Sayfası', () => {
    const c = resolveEventCta({ ...base, listingType: 'external', externalPlatform: 'IZMIR_ACIK_VERI', officialPageUrl: 'https://kultursanat.izmir.bel.tr/Etkinlikler/abc' });
    expect(c).toMatchObject({ kind: 'official', label: 'Resmî Etkinlik Sayfası' });
  });
  it('dış + hiçbir bilgi yok → Etkinliği İncele (bilgi amaçlı)', () => {
    expect(resolveEventCta({ ...base, listingType: 'external', externalPlatform: 'IZMIR_ACIK_VERI' })).toMatchObject({ kind: 'info', href: null });
  });
  it('kötü amaçlı / yabancı alan adlı link kullanılmaz', () => {
    for (const url of ['javascript:alert(1)', 'http://kultursanat.izmir.bel.tr/x', 'https://evil.example/x', 'https://user:pw@kultursanat.izmir.bel.tr/x']) {
      expect(resolveEventCta({ ...base, listingType: 'external', externalPlatform: 'IZMIR_ACIK_VERI', externalUrl: url }).href).toBeNull();
    }
  });
});

describe('fiyat gösterimi', () => {
  it('fiyatı bilinmeyen dış etkinlik "Ücretsiz" gösterilmez', () => {
    const e = { isFree: false, price: 0, tags: ['fiyat-bilinmiyor'] } as never;
    expect(isPriceUnknown(e)).toBe(true);
    expect(formatPrice(e)).toBe('Fiyat kaynakta');
    expect(formatPrice({ isFree: true, price: 0, tags: [] } as never)).toBe('Ücretsiz');
  });
});

describe('isPubliclyListable', () => {
  const now = new Date('2026-12-08T09:00:00Z');
  it('devam eden dış sergi listelenir, dahili başlamış etkinlik listelenmez', () => {
    const ongoing = { startDate: '2025-12-11T15:00:00Z', endDate: '2026-12-13T15:00:00Z' };
    expect(isPubliclyListable({ ...ongoing, listingType: 'external' }, now)).toBe(true);
    expect(isPubliclyListable({ ...ongoing, listingType: 'internal' }, now)).toBe(false);
  });
  it('bitmiş dış etkinlik listelenmez', () => {
    expect(isPubliclyListable({ startDate: '2026-12-01T15:00:00Z', endDate: '2026-12-02T15:00:00Z', listingType: 'external' }, now)).toBe(false);
  });
});
