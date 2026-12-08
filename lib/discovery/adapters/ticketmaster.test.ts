import { beforeEach, describe, expect, it, vi } from 'vitest';
import page0 from './__fixtures__/ticketmaster-page0.json';
import page1 from './__fixtures__/ticketmaster-page1.json';

const fetchState = vi.hoisted(() => ({ urls: [] as string[], impl: null as null | ((url: string) => Promise<Response>) }));
vi.mock('@/lib/discovery/http', async (orig) => {
  const actual = await orig<typeof import('@/lib/discovery/http')>();
  return {
    ...actual,
    discoveryFetch: (url: string) => {
      fetchState.urls.push(url);
      return fetchState.impl!(url);
    }
  };
});

import {
  buildAffiliateUrl,
  buildEventsUrl,
  clearTicketmasterCache,
  getTicketmasterConfig,
  normalizeTicketmasterEvent,
  parseTicketmasterPage,
  providerOf,
  scrapeTicketmaster
} from './ticketmaster';
import { DiscoveryFetchError, redactUrl } from '@/lib/discovery/http';
import { getSourceById, publishGate, sourceGate } from '@/lib/discovery/sources';

const now = new Date('2026-12-08T09:00:00Z');
const env = (over: Record<string, string> = {}) =>
  ({ TICKETMASTER_API_KEY: 'test-key-123', TICKETMASTER_MIN_INTERVAL_MS: '200', TICKETMASTER_CACHE_TTL_SEC: '0', ...over }) as unknown as NodeJS.ProcessEnv;
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
const byPage = (url: string) => Promise.resolve(json(new URL(url).searchParams.get('page') === '0' ? page0 : page1));

beforeEach(() => {
  fetchState.urls = [];
  fetchState.impl = byPage;
  clearTicketmasterCache();
});

describe('Ticketmaster — anahtar ve kapı', () => {
  it('anahtar yoksa hiç istek atılmaz, tarama eksik', async () => {
    const r = await scrapeTicketmaster({} as NodeJS.ProcessEnv, now);
    expect(fetchState.urls).toHaveLength(0);
    expect(r.events).toHaveLength(0);
    expect(r.completeness?.complete).toBe(false);
    expect(r.errors[0]).toMatch(/API anahtarı yok/);
  });

  it('anahtar olsa bile izin/onay yoksa kaynak çalışmaz ve yayınlanmaz', () => {
    const def = getSourceById('ticketmaster')!;
    expect(sourceGate(def, { DISCOVERY_SOURCES_ENABLED: 'ticketmaster' } as never).runnable).toBe(false);
    expect(sourceGate(def, { DISCOVERY_SOURCES_ENABLED: 'ticketmaster', TICKETMASTER_API_KEY: 'x' } as never).runnable).toBe(false);
    expect(publishGate(def).runnable).toBe(false);
  });

  it('istek URL: countryCode=TR, sıralı tarih penceresi; anahtar hata metinlerinde maskelenir', () => {
    const u = new URL(buildEventsUrl(getTicketmasterConfig(env()), 0, now));
    expect(u.hostname).toBe('app.ticketmaster.com');
    expect(u.searchParams.get('countryCode')).toBe('TR');
    expect(u.searchParams.get('startDateTime')).toBe('2026-12-08T09:00:00Z');
    expect(redactUrl(u.toString())).not.toContain('test-key-123');
    expect(redactUrl(u.toString())).toContain('apikey=***');
  });

  it('yapılandırma sınırları uygulanır', () => {
    const c = getTicketmasterConfig(env({ TICKETMASTER_PAGE_SIZE: '9999', TICKETMASTER_MIN_INTERVAL_MS: '1' }));
    expect(c.pageSize).toBe(200);
    expect(c.minIntervalMs).toBe(200);
  });
});

describe('Ticketmaster — sözleşme ve normalizasyon', () => {
  it('geçersiz öğe sayılır, sayfa bilgisi okunur', () => {
    const p = parseTicketmasterPage(page0);
    expect(p.invalid).toBe(1);
    expect(p.totalPages).toBe(2);
  });

  it('sağlayıcı URL alan adından; tümü Biletix sayılmaz', () => {
    expect(providerOf('https://www.biletix.com/etkinlik/X')).toBe('biletix');
    expect(providerOf('https://www.ticketmaster.com.tr/event/X')).toBe('ticketmaster');
    expect(providerOf('https://evil.example/x')).toBe('other');
  });

  it('TRY fiyat aralığı, saat dilimi, kimlikler; görsel ve açıklama kopyalanmaz', () => {
    const ev = parseTicketmasterPage(page0).events[0]!;
    const { event } = normalizeTicketmasterEvent(ev, now);
    expect(event).not.toBeNull();
    expect(event!.externalId).toBe('SYN1');
    expect(event!.startDate.toISOString()).toBe('2027-01-11T17:30:00.000Z');
    expect(event!.price).toBe(450);
    expect(event!.priceKnown).toBe(true);
    expect(event!.isFree).toBe(false);
    expect(event!.coverImage).toBe('');
    expect(event!.citySlug).toBe('istanbul');
    expect(event!.ticketUrl).toMatch(/^https:\/\/www\.biletix\.com\//);
    expect(event!.tags).toEqual(expect.arrayContaining(['saglayici-biletix', 'tm-mekan-V1', 'tm-sanatci-A1']));
  });

  it('TBA, iptal, yurt dışı alınmaz; EUR fiyat çevrilmez; satış dışı linksiz', () => {
    const all = [...parseTicketmasterPage(page0).events, ...parseTicketmasterPage(page1).events];
    const res = Object.fromEntries(all.map((e) => [e.id, normalizeTicketmasterEvent(e, now)]));
    expect(res.SYN3!.note?.code).toBe('time_unknown');
    expect(res.SYN4!.note?.code).toBe('cancelled');
    expect(res.SYN7!.note?.code).toBe('not_tr');
    expect(res.SYN5!.event!.priceKnown).toBe(false);
    expect(res.SYN5!.event!.price).toBe(0);
    expect(res.SYN6!.event!.ticketUrl).toBeNull();
    expect(res.SYN6!.event!.tags).toContain('satista-degil');
    expect(res.SYN6!.event!.startDate.toISOString()).toBe('2027-03-05T16:00:00.000Z');
  });
});

describe('Ticketmaster — sayfalama, hız ve hata', () => {
  it('tüm sayfalar gezilir; tarama tam', async () => {
    const r = await scrapeTicketmaster(env(), now);
    expect(fetchState.urls).toHaveLength(2);
    expect(r.events.map((e) => e.externalId).sort()).toEqual(['SYN1', 'SYN2', 'SYN5', 'SYN6']);
    expect(r.completeness?.complete).toBe(true);
    expect(r.errors.join('\n')).not.toContain('test-key-123');
  });

  it('istekler arası en az bekleme süresi uygulanır', async () => {
    const t = Date.now();
    await scrapeTicketmaster(env({ TICKETMASTER_MIN_INTERVAL_MS: '300' }), now);
    expect(Date.now() - t).toBeGreaterThanOrEqual(290);
  });

  it('sayfa sınırı → eksik (truncated) tarama', async () => {
    const r = await scrapeTicketmaster(env({ TICKETMASTER_MAX_PAGES: '1' }), now);
    expect(fetchState.urls).toHaveLength(1);
    expect(r.completeness?.truncated).toBe(true);
    expect(r.completeness?.complete).toBe(false);
  });

  it('derin sayfalama sınırı (size*page < 1000)', async () => {
    fetchState.impl = () => Promise.resolve(json({ ...page0, page: { size: 200, totalElements: 9000, totalPages: 45, number: 0 } }));
    const r = await scrapeTicketmaster(env({ TICKETMASTER_PAGE_SIZE: '200', TICKETMASTER_MAX_PAGES: '50', TICKETMASTER_MIN_INTERVAL_MS: '200' }), now);
    expect(fetchState.urls).toHaveLength(5);
    expect(r.completeness?.truncated).toBe(true);
  }, 10_000);

  it('429 (hız sınırı) → tarama eksik, silme/bayatlama tetiklenmez', async () => {
    fetchState.impl = () => Promise.reject(new DiscoveryFetchError('rate_limited', 'HTTP 429', 429));
    const r = await scrapeTicketmaster(env(), now);
    expect(r.completeness?.complete).toBe(false);
    expect(r.errors[0]).toMatch(/rate_limited/);
  });

  it('401 → anahtar geçersiz uyarısı', async () => {
    fetchState.impl = () => Promise.reject(new DiscoveryFetchError('blocked', 'HTTP 401', 401));
    const r = await scrapeTicketmaster(env(), now);
    expect(r.errors.join(' ')).toMatch(/anahtar geçersiz/);
  });

  it('önbellek: TTL içinde aynı sayfa tekrar istenmez', async () => {
    await scrapeTicketmaster(env({ TICKETMASTER_CACHE_TTL_SEC: '600' }), now);
    await scrapeTicketmaster(env({ TICKETMASTER_CACHE_TTL_SEC: '600' }), now);
    expect(fetchState.urls).toHaveLength(2);
  });
});

describe('Ticketmaster — affiliate', () => {
  it('yapılandırma yoksa affiliate link üretilmez', () => {
    expect(buildAffiliateUrl('https://www.biletix.com/x', null)).toBeNull();
  });
  it('yalnız Impact alan adlı https taban kabul edilir', () => {
    expect(buildAffiliateUrl('https://www.biletix.com/x', 'https://evil.example/c/1')).toBeNull();
    expect(buildAffiliateUrl('https://www.biletix.com/x', 'http://ticketmaster.evyy.net/c/1/2/3')).toBeNull();
    const u = buildAffiliateUrl('https://www.biletix.com/x', 'https://ticketmaster.evyy.net/c/1/2/3');
    expect(new URL(u!).searchParams.get('u')).toBe('https://www.biletix.com/x');
  });
});
