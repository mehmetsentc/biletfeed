import { beforeEach, describe, expect, it, vi } from 'vitest';
import list from './__fixtures__/izmir-list.json';
import detail6583 from './__fixtures__/izmir-detail-6583.json';
import detail6835 from './__fixtures__/izmir-detail-6835.json';
import notFound from './__fixtures__/izmir-detail-notfound.json';

const fetchState = vi.hoisted(() => ({
  impl: null as null | ((url: string) => Promise<Response>)
}));

vi.mock('@/lib/discovery/http', async (orig) => {
  const actual = await orig<typeof import('@/lib/discovery/http')>();
  return { ...actual, discoveryFetch: (url: string) => fetchState.impl!(url) };
});

import {
  htmlToPlainText,
  isGenericVenueName,
  normalizeIzmirEvent,
  parseIzmirDate,
  parseIzmirDetail,
  parseIzmirList,
  scrapeIzmirOpenData
} from './izmir';
import { DiscoveryFetchError } from '@/lib/discovery/http';
import { validateScrapedEvent } from '@/lib/discovery/validate';
import { getSourceById, publishGate, sourceGate } from '@/lib/discovery/sources';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function routeFixtures(url: string): Promise<Response> {
  if (url.endsWith('/etkinlikler')) return Promise.resolve(json(list));
  if (url.endsWith('/etkinlik/6583')) return Promise.resolve(json(detail6583));
  if (url.endsWith('/etkinlik/6835')) return Promise.resolve(json(detail6835));
  return Promise.resolve(json(notFound));
}

describe('İzmir açık veri — sözleşme', () => {
  it('liste dizi değilse hata, geçersiz öğeleri sayar', () => {
    expect(() => parseIzmirList({ hata: 1 })).toThrow();
    const r = parseIzmirList([...list, { Adi: 'Idsiz' }, null]);
    expect(r.items).toHaveLength(2);
    expect(r.invalid).toBe(2);
  });

  it('bilinmeyen kimlikte tümü null detay → null', () => {
    expect(parseIzmirDetail(notFound)).toBeNull();
    expect(parseIzmirDetail(detail6583)?.Adi).toBeTruthy();
  });

  it('saat dilimsiz tarih Europe/Istanbul (+03:00) yorumlanır; bozuk tarih null', () => {
    expect(parseIzmirDate('2026-12-13T18:00:00')?.toISOString()).toBe('2026-12-13T15:00:00.000Z');
    expect(parseIzmirDate('2026-12-13T18:00:00Z')?.toISOString()).toBe('2026-12-13T18:00:00.000Z');
    expect(parseIzmirDate('13.12.2026')).toBeNull();
    expect(parseIzmirDate(null)).toBeNull();
    expect(parseIzmirDate(undefined)).toBeNull();
  });

  it('HTML düz metne çevrilir ve kısaltılır', () => {
    expect(htmlToPlainText('<p>Merhaba&nbsp;<b>&#199;ankaya</b></p>')).toBe('Merhaba Çankaya');
    expect(htmlToPlainText('a'.repeat(50), 10).length).toBeLessThanOrEqual(11);
    // Kaynak verisindeki bozuk kesme işareti (gerçek kayıt 6835)
    expect(htmlToPlainText('İzmir"in ve Müzesi"nin (APİKAM)')).toBe("İzmir'in ve Müzesi'nin (APİKAM)");
    // Gerçek tırnaklar korunur
    expect(htmlToPlainText('SERGİ: "Görsel Hafıza" Ahmet')).toBe('SERGİ: "Görsel Hafıza" Ahmet');
    expect(htmlToPlainText(null)).toBe('');
  });

  it('toplu mekan adları tanınır', () => {
    expect(isGenericVenueName('İlçe Çok Amaçlı Salonlar')).toBe(true);
    expect(isGenericVenueName('Ahmet Piriştina Kent Arşivi ve Müzesi')).toBe(false);
  });
});

describe('İzmir açık veri — normalizasyon', () => {
  const now = new Date('2026-12-08T09:00:00Z');

  it('6583: devam eden sergi; il İzmir, Çankaya mahallesi Ankara sayılmaz; görsel kopyalanmaz', () => {
    const item = parseIzmirList(list).items.find((i) => i.Id === 6583)!;
    const { events } = normalizeIzmirEvent(item, parseIzmirDetail(detail6583));
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e.platform).toBe('IZMIR_ACIK_VERI');
    expect(e.externalId).toBe('6583');
    expect(e.title.startsWith('SERGİ')).toBe(false);
    expect(e.citySlug).toBe('izmir');
    expect(e.coverImage).toBe('');
    expect(e.isFree).toBe(true);
    expect(e.priceKnown).toBe(true);
    expect(e.ticketUrl).toBeNull();
    expect(e.tags).toEqual(expect.arrayContaining(['acik-veri', 'izmir-bb', 'ucretsiz']));
    expect(e.externalUrl).toMatch(/^https:\/\/kultursanat\.izmir\.bel\.tr\/Etkinlikler\//);
    expect(e.startDate.getTime()).toBeLessThan(now.getTime());
    expect(e.endDate!.getTime()).toBeGreaterThan(now.getTime());
    const v = validateScrapedEvent(e, now);
    expect(v.valid).toBe(true);
  });

  it('6835: toplu mekan → mekan/adres/ilçe atanmaz, il yine İzmir', () => {
    const item = parseIzmirList(list).items.find((i) => i.Id === 6835)!;
    const { events, notes } = normalizeIzmirEvent(item, parseIzmirDetail(detail6835));
    expect(events).toHaveLength(1);
    expect(events[0].venue).toBeUndefined();
    expect(events[0].address).toBeUndefined();
    expect(events[0].citySlug).toBe('izmir');
    expect((events[0].tags ?? []).some((t) => t.startsWith('ilce-'))).toBe(false);
    expect(notes.map((n) => n.code)).toContain('generic_venue');
  });

  it('detay yoksa liste verisiyle devam eder', () => {
    const item = parseIzmirList(list).items[0]!;
    const { events, notes } = normalizeIzmirEvent(item, null);
    expect(events).toHaveLength(1);
    expect(notes.map((n) => n.code)).toContain('detail_missing');
  });

  it('null alanlarda çökmez: başlangıçsız kayıt üretilmez, bitişsiz kayıtta süre uydurulmaz', () => {
    const r1 = normalizeIzmirEvent({ Id: 1 } as never, null);
    expect(r1.events).toHaveLength(0);
    expect(r1.notes.map((n) => n.code)).toContain('start_missing');

    const r2 = normalizeIzmirEvent({ Id: 2, Adi: 'Konser', EtkinlikBaslamaTarihi: '2026-12-20T20:00:00' } as never, null);
    expect(r2.events).toHaveLength(1);
    expect(r2.events[0].endDate!.getTime()).toBe(r2.events[0].startDate.getTime());
    expect(r2.events[0].tags).toContain('bitis-bilinmiyor');
    // Ücret bilinmiyor: ücretsiz denmez, fiyat bilinir sayılmaz, link uydurulmaz
    expect(r2.events[0].isFree).toBe(false);
    expect(r2.events[0].priceKnown).toBe(false);
    expect(r2.events[0].ticketUrl).toBeNull();
    expect(r2.events[0].tags).toContain('bilgi-amacli');
    expect(r2.events[0].externalUrl).toBe('');
  });

  it('çok seanslı etkinlik: seans başına kayıt, rezervasyon ipucu etiketlenir, kötü link reddedilir', () => {
    const d = {
      Adi: 'Tiyatro',
      SeansListesi: [
        { SeansBaslangicTarihi: '2026-12-20T20:00:00', SeansBitisTarihi: '2026-12-20T22:00:00', UcretsizMi: true, BiletSatisAciklama: 'Ücretsizdir, rezervasyon gereklidir', BiletSatisLinki: null },
        { SeansBaslangicTarihi: '2026-12-21T20:00:00', SeansBitisTarihi: '2026-12-21T22:00:00', UcretsizMi: false, BiletSatisLinki: 'http://evil.example/redirect?u=x' }
      ]
    };
    const { events, notes } = normalizeIzmirEvent({ Id: 9 } as never, parseIzmirDetail(d));
    expect(events.map((e) => e.externalId)).toEqual(['9-202612202000', '9-202612212000']);
    expect(events[0].tags).toContain('rezervasyon-gerekli');
    expect(events[1].ticketUrl).toBeNull();
    expect(events[1].tags).toContain('bilgi-amacli');
    expect(notes.map((n) => n.code)).toContain('ticket_link_rejected');
  });
});

describe('İzmir açık veri — ağ', () => {
  beforeEach(() => {
    fetchState.impl = routeFixtures;
  });

  it('liste + detaylar → tam tarama', async () => {
    const r = await scrapeIzmirOpenData();
    expect(r.events).toHaveLength(2);
    expect(r.completeness?.complete).toBe(true);
    expect(r.completeness?.detailOk).toBe(2);
  });

  it('JSON olmayan yanıt → liste hatası, tarama eksik', async () => {
    fetchState.impl = () => Promise.resolve(new Response('<html>bakım</html>', { status: 200 }));
    const r = await scrapeIzmirOpenData();
    expect(r.events).toHaveLength(0);
    expect(r.completeness?.complete).toBe(false);
    expect(r.errors[0]).toMatch(/JSON değil/);
  });

  it('zaman aşımı → liste hatası, tarama eksik (silme/bayatlama tetiklenmez)', async () => {
    fetchState.impl = () => Promise.reject(new DiscoveryFetchError('timeout', 'zaman aşımı'));
    const r = await scrapeIzmirOpenData();
    expect(r.events).toHaveLength(0);
    expect(r.completeness?.complete).toBe(false);
  });

  it('detay zaman aşımında liste verisiyle devam eder', async () => {
    fetchState.impl = (url) =>
      url.endsWith('/etkinlikler') ? routeFixtures(url) : Promise.reject(new DiscoveryFetchError('timeout', 'zaman aşımı'));
    const r = await scrapeIzmirOpenData();
    expect(r.events).toHaveLength(2);
    expect(r.completeness?.detailFallback).toBe(2);
  });
});

describe('İzmir kaynak kaydı — lisans ve onay', () => {
  const def = getSourceById('izmir-acik-veri')!;

  it('CC BY 4.0 atıf metni ve bağlantıları tanımlı; görsel hakkı yok', () => {
    expect(def.kind).toBe('OPEN_DATA');
    expect(def.legal.license).toMatch(/CC BY 4\.0/);
    expect(def.legal.attributionText).toMatch(/İzmir Büyükşehir Belediyesi Açık Veri Portalı — CC BY 4\.0/);
    expect(def.legal.attributionText).toMatch(/biçimlendirilmiştir/);
    expect(def.legal.attributionLinks.length).toBeGreaterThanOrEqual(2);
    expect(def.legal.imageRights).not.toBe('granted');
  });

  it('teknik izin var ama kullanıcı yayın onayı olmadan yayın kapısı kapalı', () => {
    expect(sourceGate(def, { DISCOVERY_SOURCES_ENABLED: 'izmir-acik-veri' } as never).runnable).toBe(true);
    expect(sourceGate(def, {} as never).runnable).toBe(false);
    expect(publishGate(def).runnable).toBe(false);
  });
});
