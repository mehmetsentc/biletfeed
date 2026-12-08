import { describe, expect, it } from 'vitest';
import { checkExternalTicketUrl } from '@/lib/discovery/safe-url';
import { getEventTicketUrl, getSafeExternalTicketUrl } from '@/lib/events/ticket-url';
import { buildEventSchema } from '@/lib/seo/schemas';
import type { MockEvent } from '@/lib/data/mock-events';

function ev(over: Partial<MockEvent> = {}): MockEvent {
  return {
    id: 'e1', slug: 'duman-konseri', title: 'Duman Konseri', description: 'x', shortDescription: 'x',
    coverImage: 'https://x/y.jpg', gallery: [], category: 'Konser', categorySlug: 'muzik', eventType: 'concert',
    city: 'İstanbul', citySlug: 'istanbul', venue: 'Zorlu PSM', address: '', organizer: 'Bubilet', organizerSlug: 'b',
    startDate: '2099-01-01T18:00:00.000Z', endDate: '2099-01-01T21:00:00.000Z', price: 500, currency: 'TRY',
    isFree: false, isFeatured: false, isTrending: false, attendees: 0, capacity: 0, tags: [],
    listingType: 'external', externalPlatform: 'BUBILET', externalUrl: 'https://www.bubilet.com.tr/istanbul/etkinlik/duman',
    ...over
  };
}

describe('güvenli bilet bağlantısı', () => {
  it.each([
    ['https://www.bubilet.com.tr/istanbul/etkinlik/x', true],
    ['http://www.bubilet.com.tr/x', false],
    ['https://bubilet.com.tr.evil.com/x', false],
    ['https://evil.com/?bubilet.com.tr', false],
    ['javascript:alert(1)', false],
    ['https://user:pw@bubilet.com.tr/x', false],
    ['https://www.bubilet.com.tr/login?redirect=https://evil.com', false],
    ['https://www.bubilet.com.tr/login?next=/sepet', true],
    ['https://xn--bbilet-gva.com.tr/x', false]
  ])('%s → %s', (url, ok) => {
    expect(!!checkExternalTicketUrl(url, 'BUBILET').url).toBe(ok);
  });

  it('platform alan adı uyuşmazsa reddedilir (Passo kaydında Bubilet linki)', () => {
    expect(checkExternalTicketUrl('https://www.bubilet.com.tr/x', 'PASSO').url).toBeNull();
  });

  it('harici etkinlik asla BiletFeed ödeme akışına gitmez', () => {
    expect(getEventTicketUrl(ev())).toMatch(/^https:\/\/www\.bubilet\.com\.tr/);
    expect(getEventTicketUrl(ev({ externalUrl: 'https://evil.com/x' }))).toBe('/etkinlik/duman-konseri');
    expect(getEventTicketUrl(ev({ externalUrl: undefined }))).toBe('/etkinlik/duman-konseri');
    expect(getEventTicketUrl(ev({ listingType: 'internal' }))).toBe('/etkinlik/duman-konseri/bilet');
    expect(getSafeExternalTicketUrl(ev({ listingType: 'internal' }))).toBeNull();
  });
});

describe('Event JSON-LD doğrulanmamış veri koruması', () => {
  it('fiyat bilinmiyorsa offers yok', () => {
    const s = buildEventSchema(ev({ price: 0, tags: ['fiyat-bilinmiyor'] })) as Record<string, unknown>;
    expect(s.offers).toBeUndefined();
  });
  it('harici kayıtta fiyat 0 ve ücretsiz değilse offers yok', () => {
    expect((buildEventSchema(ev({ price: 0 })) as Record<string, unknown>).offers).toBeUndefined();
  });
  it('doğrulanmış fiyat + güvenli link → offers satış platformuna gider', () => {
    const s = buildEventSchema(ev()) as { offers?: { url: string; price: number } };
    expect(s.offers?.url).toMatch(/bubilet\.com\.tr/);
    expect(s.offers?.price).toBe(500);
  });
  it('güvensiz link → offers ve organizer url yok', () => {
    const s = buildEventSchema(ev({ externalUrl: 'https://evil.com' })) as { offers?: unknown; organizer: { url?: string } };
    expect(s.offers).toBeUndefined();
    expect(s.organizer.url).toBeUndefined();
  });
});
