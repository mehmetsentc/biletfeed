import { z } from 'zod';
import type { ScrapedEventRaw, ScraperAdapter, ScraperResult } from '@/lib/scraper/types';
import { discoveryFetch, DiscoveryFetchError } from '@/lib/discovery/http';
import { cityFieldsFromEvidence, type LocationEvidence } from '@/lib/discovery/location';
import { checkExternalTicketUrl } from '@/lib/discovery/safe-url';
import { mapCategory } from '@/lib/scraper/normalize';

/**
 * Ticketmaster Discovery API v2 (GÖREV 06.3) — ortak (PARTNER_API) kaynak.
 *
 * - Anahtar (TICKETMASTER_API_KEY) yalnız sunucuda; yoksa adapter hiç istek
 *   atmaz (kaynak kapısı da "API anahtarı bekliyor" der).
 * - countryCode=TR. Tüm etkinliklerin Biletix olduğu VARSAYILMAZ: sağlayıcı
 *   etkinlik URL'sinin alan adından okunur (biletix.com → Biletix).
 * - Sayfalama: size*page < 1000 (derin sayfalama sınırı), sayfa sayısı sınırlı.
 * - Artımlı senkron: Discovery API'de "updatedSince" yoktur; tarama
 *   startDateTime=şimdi … endDateTime=şimdi+pencere aralığıyla yapılır, kaynak
 *   kimliği (event id) ile eşleşme dedupe katmanında olur.
 * - Hız: istekler sıralı, aralarında en az TICKETMASTER_MIN_INTERVAL_MS (varsayılan
 *   550 ms ≈ <2 istek/sn; SSS 2/sn, belge 5/sn diyor — düşük olanı esas).
 *   429/5xx yeniden denemesi discoveryFetch'te (Retry-After'a uyar).
 * - Kota: günlük 5000 varsayılan; tek çalışma kaynak kaydındaki maxRequests
 *   (20) ile sınırlı. Yanıtlar süreç içi önbellekte TTL kadar tutulur.
 * - Görseller kopyalanmaz (görsel başına hak/attribution: per_item).
 * - Affiliate: Impact onayı ve yapılandırılmış bağlantı tabanı olmadan izleme
 *   linki ÜRETİLMEZ (buildAffiliateUrl → null).
 */

export const TICKETMASTER_API_BASE = 'https://app.ticketmaster.com/discovery/v2';
const DEEP_PAGING_LIMIT = 1000;

export interface TicketmasterConfig {
  apiKey: string | null;
  pageSize: number;
  maxPages: number;
  windowDays: number;
  minIntervalMs: number;
  cacheTtlMs: number;
  dailyQuota: number;
  /** Impact izleme bağlantısı tabanı (onaydan sonra); yoksa affiliate link yok */
  affiliateBase: string | null;
}

function intEnv(env: NodeJS.ProcessEnv, name: string, def: number, min: number, max: number): number {
  const n = Number(env[name]);
  if (!Number.isFinite(n) || env[name] === undefined || env[name] === '') return def;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export function getTicketmasterConfig(env: NodeJS.ProcessEnv = process.env): TicketmasterConfig {
  const key = env.TICKETMASTER_API_KEY?.trim();
  return {
    apiKey: key ? key : null,
    pageSize: intEnv(env, 'TICKETMASTER_PAGE_SIZE', 100, 1, 200),
    maxPages: intEnv(env, 'TICKETMASTER_MAX_PAGES', 5, 1, 50),
    windowDays: intEnv(env, 'TICKETMASTER_WINDOW_DAYS', 120, 1, 730),
    minIntervalMs: intEnv(env, 'TICKETMASTER_MIN_INTERVAL_MS', 550, 200, 10_000),
    cacheTtlMs: intEnv(env, 'TICKETMASTER_CACHE_TTL_SEC', 900, 0, 86_400) * 1000,
    dailyQuota: intEnv(env, 'TICKETMASTER_DAILY_QUOTA', 5000, 1, 1_000_000),
    affiliateBase: env.TICKETMASTER_AFFILIATE_BASE?.trim() || null
  };
}

/** Impact (affiliate) ağına ait bilinen izleme alan adları */
const AFFILIATE_HOST = /(^|\.)(evyy\.net|sjv\.io|pxf\.io|impactradius-go\.com)$/i;

/**
 * Affiliate bağlantısı: yalnız onaylı (yapılandırılmış) Impact tabanı varsa.
 * Sahte/uydurma izleme linki üretilmez.
 */
export function buildAffiliateUrl(eventUrl: string, base: string | null): string | null {
  if (!base) return null;
  let b: URL;
  try {
    b = new URL(base);
  } catch {
    return null;
  }
  if (b.protocol !== 'https:' || !AFFILIATE_HOST.test(b.hostname) || b.username || b.password) return null;
  b.searchParams.set('u', eventUrl);
  return b.toString();
}

// ── Sözleşme (zod) ─────────────────────────────────────────────────────────
const s = z.string().nullish();

const VenueSchema = z
  .object({
    id: s,
    name: s,
    city: z.object({ name: s }).passthrough().nullish(),
    country: z.object({ countryCode: s }).passthrough().nullish(),
    address: z.object({ line1: s }).passthrough().nullish()
  })
  .passthrough();

const AttractionSchema = z.object({ id: s, name: s }).passthrough();

export const TicketmasterEventSchema = z
  .object({
    id: z.string().min(1),
    name: s,
    url: s,
    dates: z
      .object({
        start: z
          .object({
            localDate: s,
            localTime: s,
            dateTime: s,
            dateTBD: z.boolean().nullish(),
            dateTBA: z.boolean().nullish(),
            timeTBA: z.boolean().nullish(),
            noSpecificTime: z.boolean().nullish()
          })
          .passthrough()
          .nullish(),
        end: z.object({ localDate: s, localTime: s, dateTime: s }).passthrough().nullish(),
        timezone: s,
        status: z.object({ code: s }).passthrough().nullish()
      })
      .passthrough()
      .nullish(),
    priceRanges: z
      .array(z.object({ type: s, currency: s, min: z.number().nullish(), max: z.number().nullish() }).passthrough())
      .nullish(),
    classifications: z
      .array(
        z
          .object({ segment: z.object({ name: s }).passthrough().nullish(), genre: z.object({ name: s }).passthrough().nullish() })
          .passthrough()
      )
      .nullish(),
    _embedded: z
      .object({ venues: z.array(VenueSchema).nullish(), attractions: z.array(AttractionSchema).nullish() })
      .passthrough()
      .nullish()
  })
  .passthrough();
export type TicketmasterEvent = z.infer<typeof TicketmasterEventSchema>;

export const TicketmasterPageSchema = z
  .object({
    _embedded: z.object({ events: z.array(z.unknown()).nullish() }).passthrough().nullish(),
    page: z
      .object({ size: z.number(), totalElements: z.number(), totalPages: z.number(), number: z.number() })
      .passthrough()
      .nullish()
  })
  .passthrough();

export function parseTicketmasterPage(json: unknown): {
  events: TicketmasterEvent[];
  invalid: number;
  totalPages: number;
  number: number;
} {
  const page = TicketmasterPageSchema.parse(json);
  const items = page._embedded?.events ?? [];
  const events: TicketmasterEvent[] = [];
  let invalid = 0;
  for (const it of items) {
    const r = TicketmasterEventSchema.safeParse(it);
    if (r.success) events.push(r.data);
    else invalid++;
  }
  return { events, invalid, totalPages: page.page?.totalPages ?? 0, number: page.page?.number ?? 0 };
}

// ── Normalizasyon ──────────────────────────────────────────────────────────
export interface TicketmasterNote {
  externalId: string;
  code: string;
  detail: string;
}

/** Saat dilimli yerel tarih: Türkiye için +03:00; başka dilimde dateTime (UTC) zorunlu */
function startOf(ev: TicketmasterEvent): Date | null {
  const st = ev.dates?.start;
  if (!st || st.dateTBA || st.dateTBD || st.timeTBA || st.noSpecificTime) return null;
  if (st.dateTime) {
    const d = new Date(st.dateTime);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (st.localDate && st.localTime && (ev.dates?.timezone ?? '') === 'Europe/Istanbul') {
    const d = new Date(`${st.localDate}T${st.localTime.length === 5 ? `${st.localTime}:00` : st.localTime}+03:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function endOf(ev: TicketmasterEvent): Date | null {
  const en = ev.dates?.end;
  if (en?.dateTime) {
    const d = new Date(en.dateTime);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (en?.localDate && en.localTime && (ev.dates?.timezone ?? '') === 'Europe/Istanbul') {
    const d = new Date(`${en.localDate}T${en.localTime.length === 5 ? `${en.localTime}:00` : en.localTime}+03:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export type TicketmasterProvider = 'biletix' | 'ticketmaster' | 'other';

export function providerOf(url: string | null | undefined): TicketmasterProvider {
  if (!url) return 'other';
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (h === 'biletix.com' || h.endsWith('.biletix.com')) return 'biletix';
    if (/(^|\.)ticketmaster\.(com|com\.tr)$/.test(h)) return 'ticketmaster';
    return 'other';
  } catch {
    return 'other';
  }
}

export function normalizeTicketmasterEvent(
  ev: TicketmasterEvent,
  now: Date = new Date()
): { event: ScrapedEventRaw | null; note?: TicketmasterNote } {
  const id = ev.id;
  const status = (ev.dates?.status?.code ?? '').toLowerCase();
  if (status === 'cancelled' || status === 'canceled') return { event: null, note: { externalId: id, code: 'cancelled', detail: 'İptal — alınmadı' } };
  if (status === 'postponed') return { event: null, note: { externalId: id, code: 'postponed', detail: 'Ertelendi, yeni tarih yok — alınmadı' } };

  const title = (ev.name ?? '').replace(/\s+/g, ' ').trim();
  if (!title) return { event: null, note: { externalId: id, code: 'title_missing', detail: 'Başlık yok' } };

  const start = startOf(ev);
  if (!start) return { event: null, note: { externalId: id, code: 'time_unknown', detail: 'Tarih/saat belirsiz (TBA/TBD) — saat uydurulmaz' } };

  const venue = ev._embedded?.venues?.[0];
  const country = venue?.country?.countryCode?.toUpperCase();
  if (country && country !== 'TR') return { event: null, note: { externalId: id, code: 'not_tr', detail: `Ülke ${country}` } };
  const cityName = venue?.city?.name?.trim() ?? '';
  const evidence: LocationEvidence[] = [];
  if (cityName) evidence.push({ source: 'structured', value: cityName });
  const address = venue?.address?.line1?.trim();
  if (address) evidence.push({ source: 'venue_address', value: address });
  const loc = cityFieldsFromEvidence(evidence);

  const tags = ['ticketmaster'];
  let end = endOf(ev);
  if (!end || end.getTime() < start.getTime()) {
    end = start;
    tags.push('bitis-bilinmiyor');
  }

  // Bağlantı: yalnız güvenli link kontrolünden geçen resmî etkinlik URL'si
  const checked = checkExternalTicketUrl(ev.url ?? '', 'TICKETMASTER').url;
  const provider = providerOf(checked);
  if (provider !== 'other') tags.push(`saglayici-${provider}`);
  const offsale = status === 'offsale';
  if (offsale) tags.push('satista-degil');
  if (status === 'rescheduled') tags.push('tarih-degisti');

  // Fiyat: yalnız TRY aralığı "bilinir"; başka para birimi çevrilmez
  const tryRanges = (ev.priceRanges ?? []).filter((p) => (p.currency ?? '').toUpperCase() === 'TRY' && typeof p.min === 'number');
  const priceKnown = tryRanges.length > 0;
  const price = priceKnown ? Math.min(...tryRanges.map((p) => p.min as number)) : 0;

  const segs = (ev.classifications ?? []).flatMap((c) => [c.segment?.name ?? '', c.genre?.name ?? '']).filter(Boolean);
  const venueName = venue?.name?.trim() || undefined;
  // Açıklama kaynaktan kopyalanmaz; yalnız olgusal özet
  const description = [title, venueName, cityName].filter(Boolean).join(' — ');
  const { categorySlug, eventType } = mapCategory(title, '', segs);

  const performers = (ev._embedded?.attractions ?? []).map((a) => a.id).filter(Boolean);
  if (venue?.id) tags.push(`tm-mekan-${venue.id}`);
  for (const a of performers.slice(0, 5)) tags.push(`tm-sanatci-${a}`);

  return {
    event: {
      platform: 'TICKETMASTER',
      externalId: id,
      externalUrl: checked ?? '',
      ticketUrl: offsale || start.getTime() < now.getTime() ? null : checked,
      title,
      description,
      shortDescription: description.slice(0, 200),
      coverImage: '',
      ...loc,
      venue: venueName,
      address: address || undefined,
      categorySlug,
      eventType,
      startDate: start,
      endDate: end,
      price,
      isFree: false,
      priceKnown,
      tags
    }
  };
}

// ── Ağ ─────────────────────────────────────────────────────────────────────
const cache = new Map<string, { at: number; body: unknown }>();
/** Testler için */
export function clearTicketmasterCache() {
  cache.clear();
}

function isoNoMs(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function buildEventsUrl(cfg: TicketmasterConfig, page: number, now: Date): string {
  const u = new URL(`${TICKETMASTER_API_BASE}/events.json`);
  u.searchParams.set('countryCode', 'TR');
  u.searchParams.set('size', String(cfg.pageSize));
  u.searchParams.set('page', String(page));
  u.searchParams.set('sort', 'date,asc');
  u.searchParams.set('startDateTime', isoNoMs(now));
  u.searchParams.set('endDateTime', isoNoMs(new Date(now.getTime() + cfg.windowDays * 86400_000)));
  u.searchParams.set('apikey', cfg.apiKey ?? '');
  return u.toString();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function scrapeTicketmaster(
  env: NodeJS.ProcessEnv = process.env,
  now: Date = new Date()
): Promise<ScraperResult> {
  const cfg = getTicketmasterConfig(env);
  const empty = (errors: string[], failed: number): ScraperResult => ({
    platform: 'TICKETMASTER',
    events: [],
    errors,
    completeness: {
      listingPlanned: failed, listingOk: 0, listingFailed: failed, detailPlanned: 0, detailOk: 0,
      detailFallback: 0, truncated: false, complete: false, seenExternalIds: []
    }
  });
  if (!cfg.apiKey) return empty(['ticketmaster: API anahtarı yok (TICKETMASTER_API_KEY) — istek atılmadı'], 0);

  const errors: string[] = [];
  const events: ScrapedEventRaw[] = [];
  let pagesOk = 0;
  let pagesFailed = 0;
  let totalPages = 1;
  let truncated = false;
  let lastAt = 0;

  for (let page = 0; page < totalPages; page++) {
    if (page >= cfg.maxPages || (page + 1) * cfg.pageSize > DEEP_PAGING_LIMIT) {
      truncated = true;
      break;
    }
    const url = buildEventsUrl(cfg, page, now);
    let body: unknown;
    const hit = cfg.cacheTtlMs > 0 ? cache.get(url) : undefined;
    if (hit && now.getTime() - hit.at < cfg.cacheTtlMs) {
      body = hit.body;
    } else {
      const wait = lastAt + cfg.minIntervalMs - Date.now();
      if (lastAt && wait > 0) await sleep(wait);
      try {
        lastAt = Date.now();
        const res = await discoveryFetch(url, { headers: { Accept: 'application/json' } });
        const text = await res.text();
        try {
          body = JSON.parse(text);
        } catch {
          throw new DiscoveryFetchError('http_error', `ticketmaster: geçersiz yanıt (sayfa ${page})`);
        }
        if (cfg.cacheTtlMs > 0) cache.set(url, { at: now.getTime(), body });
      } catch (e) {
        pagesFailed++;
        const kind = e instanceof DiscoveryFetchError ? e.kind : 'network';
        errors.push(`ticketmaster: sayfa ${page} alınamadı (${kind})`);
        if (kind === 'blocked') errors.push('ticketmaster: 401/403 — anahtar geçersiz veya yetkisiz');
        break; // sonraki sayfalar sırasız alınmaz; tarama eksik sayılır
      }
    }
    let parsed: ReturnType<typeof parseTicketmasterPage>;
    try {
      parsed = parseTicketmasterPage(body);
    } catch {
      pagesFailed++;
      errors.push(`ticketmaster: sayfa ${page} şemaya uymadı`);
      break;
    }
    pagesOk++;
    totalPages = parsed.totalPages;
    if (parsed.invalid) errors.push(`ticketmaster: sayfa ${page} — ${parsed.invalid} öğe şemaya uymadı`);
    for (const ev of parsed.events) {
      const r = normalizeTicketmasterEvent(ev, now);
      if (r.event) events.push(r.event);
      else if (r.note) errors.push(`ticketmaster: ${r.note.externalId} ${r.note.code} — ${r.note.detail}`);
    }
  }

  const planned = Math.min(totalPages, cfg.maxPages, Math.floor(DEEP_PAGING_LIMIT / cfg.pageSize)) || 1;
  return {
    platform: 'TICKETMASTER',
    events,
    errors,
    completeness: {
      listingPlanned: planned,
      listingOk: pagesOk,
      listingFailed: pagesFailed,
      detailPlanned: 0,
      detailOk: 0,
      detailFallback: 0,
      truncated,
      complete: pagesFailed === 0 && !truncated,
      seenExternalIds: events.map((e) => e.externalId)
    }
  };
}

export const ticketmasterAdapter: ScraperAdapter = {
  platform: 'TICKETMASTER',
  label: 'Ticketmaster Discovery API',
  scrapeNewEvents: () => scrapeTicketmaster()
};
