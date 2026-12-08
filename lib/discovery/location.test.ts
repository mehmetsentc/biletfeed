import { describe, expect, it } from 'vitest';
import { cityFieldsFromEvidence, decideEventLocation } from '@/lib/discovery/location';
import { resolveLocation } from '@/lib/discovery/provinces';
import { resolveCitySlug } from '@/lib/scraper/normalize';
import { validateScrapedEvent } from '@/lib/discovery/validate';

describe('ilçe → il eşlemesi (GÖREV 06.2)', () => {
  const cases: Array<[string, string]> = [
    ['Bodrum', 'mugla'], ['Marmaris', 'mugla'], ['Fethiye', 'mugla'],
    ['Çeşme', 'izmir'], ['ALAÇATI', 'izmir'],
    ['Kuşadası', 'aydin'], ['Didim', 'aydin'],
    ['Manavgat', 'antalya'], ['Side', 'antalya'], ['Belek', 'antalya'], ['Alanya', 'antalya'],
    ['Biga', 'canakkale'], ['Gelibolu', 'canakkale'], ['Bozcaada', 'canakkale'], ['Gökçeada', 'canakkale'],
    ['İSTANBUL', 'istanbul'], ['ığdır', 'igdir'], ['Şanlıurfa', 'sanliurfa']
  ];
  it.each(cases)('%s → %s', (input, slug) => {
    expect(resolveLocation(input)?.slug).toBe(slug);
    expect(decideEventLocation([{ source: 'district', value: input }]).slug).toBe(slug);
  });
});

describe('çok illi bölgeler otomatik atanmaz', () => {
  it.each(['Kapadokya', 'Cappadocia', 'Trakya', 'Saros', 'Karadeniz', 'Ege'])('%s', (region) => {
    expect(resolveLocation(region)).toBeNull();
    const d = decideEventLocation([{ source: 'page_text', value: `${region} Müzik Festivali` }]);
    expect(d.slug).toBeNull();
    expect(['ambiguous', 'unknown']).toContain(d.status);
  });

  it('Kapadokya + Ürgüp mekan adresi → Nevşehir (kanıtla)', () => {
    const d = decideEventLocation([
      { source: 'page_text', value: 'Kapadokya Caz Festivali' },
      { source: 'venue_address', value: 'Ürgüp, Nevşehir' }
    ]);
    expect(d.status).toBe('verified');
    expect(d.slug).toBe('nevsehir');
  });
});

describe('İstanbul varsayılanı yok', () => {
  it('boş kanıt → unknown, slug boş', () => {
    const f = cityFieldsFromEvidence([]);
    expect(f.citySlug).toBe('');
    expect(f.locationStatus).toBe('unknown');
  });
  it('resolveCitySlug boş girdide İstanbul döndürmez', () => {
    expect(resolveCitySlug('').slug).toBe('');
    expect(resolveCitySlug(undefined).slug).toBe('');
  });
  it('şehirsiz etkinlik doğrulamada reddedilir', () => {
    const now = new Date('2026-12-08T10:00:00Z');
    const f = cityFieldsFromEvidence([{ source: 'page_text', value: 'Gizemli Konser' }]);
    const r = validateScrapedEvent(
      {
        platform: 'BUBILET',
        externalId: 'x1',
        externalUrl: 'https://www.bubilet.com.tr/x/etkinlik/x1',
        title: 'Gizemli Konser',
        description: '',
        coverImage: '',
        categorySlug: 'muzik',
        eventType: 'concert',
        startDate: new Date('2026-12-20T18:00:00Z'),
        endDate: new Date('2026-12-20T21:00:00Z'),
        price: 0,
        isFree: false,
        ...f
      },
      now
    );
    expect(r.valid).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain('location_unverified');
  });
});

describe('kanıt önceliği ve çelişki', () => {
  it('Schema.org il, liste URL şehrinden üstündür', () => {
    const d = decideEventLocation([
      { source: 'listing_city', value: 'antalya' },
      { source: 'schema_org', value: 'Edirne' }
    ]);
    expect(d).toMatchObject({ status: 'verified', slug: 'edirne', source: 'schema_org' });
  });
  it('başlık, yanlış liste URL şehrinden üstündür (Bubilet örneği)', () => {
    const d = decideEventLocation([
      { source: 'page_text', value: 'Keşan Trakya Müzik Festivali' },
      { source: 'listing_city', value: 'antalya' }
    ]);
    expect(d.status).toBe('inferred');
    expect(d.slug).toBe('edirne');
  });
  it('yapılandırılmış alan ile başlık çelişirse inceleme', () => {
    const d = decideEventLocation([
      { source: 'structured', value: 'İzmir' },
      { source: 'page_text', value: 'Bodrum Yaz Konserleri' }
    ]);
    expect(d.status).toBe('conflict');
    expect(d.slug).toBeNull();
  });
  it('iki güçlü kaynak farklı il → çelişki', () => {
    const d = decideEventLocation([
      { source: 'structured', value: 'Ankara' },
      { source: 'schema_org', value: 'İzmir' }
    ]);
    expect(d.status).toBe('conflict');
  });
  it('adres metninden ilçe → il', () => {
    const d = decideEventLocation([{ source: 'address', value: 'Gümbet Mah. Bodrum / Muğla' }]);
    expect(d).toMatchObject({ status: 'verified', slug: 'mugla' });
  });
  it('başlıktaki "Van Gogh" Van iline atanmaz', () => {
    const d = decideEventLocation([{ source: 'page_text', value: 'Van Gogh Deneyim Sergisi' }]);
    expect(d.slug).toBeNull();
  });
  it('yalnız liste şehri → çıkarım (inferred)', () => {
    const d = decideEventLocation([{ source: 'listing_city', value: 'izmir' }]);
    expect(d).toMatchObject({ status: 'inferred', slug: 'izmir' });
  });
});
