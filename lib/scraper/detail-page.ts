import * as cheerio from 'cheerio';
import type { ExternalPlatform, EventType } from '@prisma/client';
import { inferEventEndDate, parseScraperDateTime } from '@/lib/scraper/dates';
import { isPlaceholderImage, pickBestImage } from '@/lib/scraper/image-utils';
import { fetchHtml } from '@/lib/scraper/fetch-html';
import {
  mapCategory,
  categorySlugToEventType,
  parsePrice,
  parseTurkishDate,
} from '@/lib/scraper/normalize';
import { PLATFORM_LABELS } from '@/lib/scraper/types';
import type { ScrapedEventRaw } from '@/lib/scraper/types';
import { mapWithConcurrency } from '@/lib/discovery/http';
import { cityFieldsFromEvidence, type LocationEvidence } from '@/lib/discovery/location';

/** Detay sayfası okunamadığında yalnız liste verisiyle oluşan kayıt etiketi */
export const DETAIL_FALLBACK_TAG = 'detay-okunamadi';

export interface EventStub {
  platform: ExternalPlatform;
  externalId: string;
  externalUrl: string;
  title?: string;
  coverImage?: string;
  startDate?: Date;
  /** Listing sayfasının etiket slug'ından gelen kategori ipucu (ör. 'muzik', 'tiyatro').
   *  Text-matching'den daha güvenilir — mevcutsa öncelikli kullanılır. */
  categoryHint?: string;
}

function meta($: cheerio.CheerioAPI, key: string): string {
  return (
    $(`meta[property="${key}"]`).attr('content') ||
    $(`meta[name="${key}"]`).attr('content') ||
    ''
  ).trim();
}

export function normalizeScraperText(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function extractDescription(
  ld: Record<string, unknown> | null,
  ogDesc: string,
  $: cheerio.CheerioAPI
): string {
  const candidates = [
    String(ld?.description || ''),
    ogDesc,
    meta($, 'og:description'),
    meta($, 'description'),
    $('meta[name="twitter:description"]').attr('content') || ''
  ]
    .map(normalizeScraperText)
    .filter(Boolean);

  const title = normalizeScraperText(String(ld?.name || meta($, 'og:title') || ''));
  const unique = candidates.find(
    (text) => text.length >= 40 && text.toLowerCase() !== title.toLowerCase()
  );

  return unique || candidates.find((text) => text.length >= 40) || '';
}

function extractJsonLdEvent(html: string): Record<string, unknown> | null {
  const $ = cheerio.load(html);
  let found: Record<string, unknown> | null = null;

  $('script[type="application/ld+json"]').each((_, el) => {
    if (found) return;
    try {
      const raw = $(el).html() || '';
      if (raw.length > 100_000) return;
      const json = JSON.parse(raw);
      const items = Array.isArray(json) ? json : [json];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        const type = row['@type'];
        if (type === 'Event' || type === 'MusicEvent') {
          found = row;
          return false;
        }
        const graph = row['@graph'];
        if (Array.isArray(graph)) {
          for (const g of graph) {
            if (g?.['@type'] === 'Event' || g?.['@type'] === 'MusicEvent') {
              found = g as Record<string, unknown>;
              return false;
            }
          }
        }
      }
    } catch {
      /* skip */
    }
  });

  return found;
}

function parseLocation(ld: Record<string, unknown>) {
  const location = ld.location as Record<string, unknown> | undefined;
  const address = location?.address as Record<string, unknown> | undefined;
  return {
    venue: String(location?.name || '').trim(),
    address: String(address?.streetAddress || address?.name || '').trim(),
    cityName: String(
      address?.addressLocality || address?.addressRegion || location?.name || ''
    ).trim()
  };
}

function metaEventStart($: cheerio.CheerioAPI): string {
  return (
    $('meta[property="event:start_time"]').attr('content') ||
    $('meta[name="event:start_time"]').attr('content') ||
    ''
  ).trim();
}

function metaEventEnd($: cheerio.CheerioAPI): string {
  return (
    $('meta[property="event:end_time"]').attr('content') ||
    $('meta[name="event:end_time"]').attr('content') ||
    ''
  ).trim();
}

/** İndirimli / güncel fiyat (üstü çizili liste fiyatından ayrı) */
function scrapeSalePrice($: cheerio.CheerioAPI): number | null {
  let sale: number | null = null;

  $('[class*="theme-green"], [class*="text-green"], [class*="text-theme-green"]').each(
    (_, el) => {
      const m = $(el).text().match(/(\d[\d.]*)\s*₺/);
      if (!m) return;
      const p = parseInt(m[1].replace(/\./g, ''), 10);
      if (p > 0) sale = sale === null ? p : Math.min(sale, p);
    }
  );

  if (sale) return sale;

  const prices: number[] = [];
  $('body *').each((_, el) => {
    if ($(el).find('[class*="line-through"]').length > 0) return;
    const text = $(el).clone().children().remove().end().text();
    const m = text.match(/^\s*(\d[\d.]*)\s*₺\s*$/);
    if (m) {
      const p = parseInt(m[1].replace(/\./g, ''), 10);
      if (p > 0) prices.push(p);
    }
  });

  if (prices.length === 0) return null;
  return Math.min(...prices);
}

function resolveStartDate(
  $: cheerio.CheerioAPI,
  ld: Record<string, unknown> | null,
  stub?: EventStub
): Date | null {
  const metaStart = metaEventStart($);
  const ldStart = String(ld?.startDate || ld?.startTime || '');

  return (
    parseScraperDateTime(metaStart) ||
    parseScraperDateTime(ldStart) ||
    stub?.startDate ||
    parseTurkishDate(ldStart || metaStart)
  );
}

function resolveEndDate(
  $: cheerio.CheerioAPI,
  platform: ExternalPlatform,
  startDate: Date,
  ld: Record<string, unknown> | null
): Date {
  const metaEnd = metaEventEnd($);
  if (metaEnd) return inferEventEndDate(startDate, metaEnd);

  // Bubilet tek saat gösterir; JSON-LD bitiş UTC kaynaklı yanıltıcı olabiliyor
  if (platform === 'BUBILET') {
    return new Date(startDate.getTime());
  }

  return inferEventEndDate(
    startDate,
    String(ld?.endDate || ld?.endTime || '')
  );
}

function resolvePrice(
  $: cheerio.CheerioAPI,
  offers?: Record<string, unknown>
): { price: number; isFree: boolean; priceKnown: boolean } {
  const htmlPrice = scrapeSalePrice($);
  if (htmlPrice) return { price: htmlPrice, isFree: false, priceKnown: true };

  const priceVal =
    offers?.lowPrice ?? offers?.price ?? offers?.highPrice;
  const priceText = priceVal != null ? String(priceVal) : '';
  const parsed = parsePrice(priceText);
  return { ...parsed, priceKnown: priceText.trim() !== '' && (parsed.isFree || parsed.price > 0) };
}

function parseImages(ld: Record<string, unknown>, ogImage: string): {
  cover: string;
  gallery: string[];
} {
  const raw = ld.image;
  const fromLd: string[] = [];
  if (typeof raw === 'string') fromLd.push(raw);
  else if (Array.isArray(raw)) {
    for (const img of raw) {
      if (typeof img === 'string') fromLd.push(img);
      else if (img && typeof img === 'object' && 'url' in img) {
        fromLd.push(String((img as { url: string }).url));
      }
    }
  }

  const gallery = [...new Set(fromLd.filter((u) => u.startsWith('http')))];
  const cover = pickBestImage(ogImage, gallery[0]) || ogImage;
  return { cover, gallery };
}

export function parseDetailPageHtml(
  html: string,
  pageUrl: string,
  platform: ExternalPlatform,
  stub?: EventStub
): ScrapedEventRaw | null {
  const $ = cheerio.load(html);
  const ld = extractJsonLdEvent(html);

  const ogTitle = meta($, 'og:title');
  const ogDesc = meta($, 'og:description') || meta($, 'description');
  const ogImage = meta($, 'og:image');

  const title = String(ld?.name || ogTitle || stub?.title || $('h1').first().text())
    .trim()
    .replace(/\s+/g, ' ');
  if (!title || title.length < 2) return null;

  const externalUrl = String(ld?.url || pageUrl).trim();
  const externalId =
    stub?.externalId ||
    externalUrl.split('/').filter(Boolean).pop() ||
    title.slice(0, 40).replace(/\s+/g, '-');

  const startRaw = String(ld?.startDate || ld?.startTime || '');
  const startDate = resolveStartDate($, ld, stub);
  if (!startDate) return null;

  const endDate = resolveEndDate($, platform, startDate, ld);

  const loc = parseLocation(ld || {});

  // GÖREV 06.2: konum kanıta dayalı çözülür; varsayılan şehir yoktur.
  // Öncelik: Schema.org addressLocality → adres → başlık/mekan adı → liste URL şehri.
  // (Bubilet URL'deki şehir yanlış olabiliyor — ör. /antalya/etkinlik/trakya-muzik-festivali)
  const locationEvidence: LocationEvidence[] = [
    { source: 'schema_org', value: loc.cityName },
    { source: 'address', value: loc.address },
    { source: 'page_text', value: title },
    { source: 'page_text', value: loc.venue || '' }
  ];
  if (platform === 'BUBILET') {
    try {
      const first = new URL(pageUrl).pathname.split('/').filter(Boolean)[0];
      if (first) locationEvidence.push({ source: 'listing_city', value: first });
    } catch { /* skip */ }
  }
  const cityFields = cityFieldsFromEvidence(locationEvidence);

  const { cover, gallery } = parseImages(ld || {}, ogImage || stub?.coverImage || '');
  const description = extractDescription(ld, ogDesc, $);

  // offers hem nesne hem dizi olabilir; diziyse ilk elemanı al
  const offersRaw = ld?.offers;
  const offers = (
    Array.isArray(offersRaw) ? offersRaw[0] : offersRaw
  ) as Record<string, unknown> | undefined;
  const { price, isFree, priceKnown } = resolvePrice($, offers);
  // Kategori: başlık/açıklama text matching her zaman önce çalışır.
  // categoryHint (etiket URL slug'ı) yalnızca text matching belirsiz kalırsa fallback'tir.
  // Bubilet bazen konserleri yanlış etiket altında listeleyebilir (ör. /etiket/spor altında konser).
  let categorySlug: string;
  let eventType: EventType;

  // Sayfa içindeki '#Tiyatro', '#Konser' gibi etiket linklerini ipucu olarak topla
  const categoryHints: string[] = [];
  if (platform === 'BUBILET') {
    $('a[href*="/etiket/"]').each((_, el) => {
      const text = $(el).text().replace(/^#/, '').trim();
      if (text) categoryHints.push(text);
    });
  }

  const textResult = mapCategory(title, description, categoryHints);

  if (textResult.categorySlug !== 'diger' && textResult.categorySlug !== 'online') {
    // Text matching net sonuç buldu — doğrudan kullan
    ({ categorySlug, eventType } = textResult);
  } else if (platform === 'BUBILET' && stub?.categoryHint) {
    // Text matching belirsiz — etiket URL hint'ini fallback olarak kullan
    categorySlug = stub.categoryHint;
    eventType = categorySlugToEventType(stub.categoryHint);
  } else {
    ({ categorySlug, eventType } = textResult);
  }

  const tags = [PLATFORM_LABELS[platform]];
  if (isPlaceholderImage(cover)) tags.push('eksik-gorsel');
  if (description.length < 40) tags.push('eksik-aciklama');

  const shortDescription =
    description.length >= 40
      ? description.slice(0, 160)
      : normalizeScraperText(meta($, 'og:description')).slice(0, 160);

  return {
    platform,
    externalId,
    externalUrl: externalUrl.startsWith('http')
      ? externalUrl
      : new URL(externalUrl, pageUrl).href,
    title,
    description,
    shortDescription,
    coverImage: cover || stub?.coverImage || '',
    gallery,
    ...cityFields,
    cityName: cityFields.cityName,
    venue: loc.venue,
    address: loc.address,
    categorySlug,
    eventType: eventType as EventType,
    startDate,
    endDate,
    price,
    isFree,
    isOnline: /online|canlı/i.test(`${title} ${description}`),
    tags,
    priceKnown
  };
}

export async function enrichEventFromDetailPage(
  stub: EventStub
): Promise<ScrapedEventRaw | null> {
  try {
    const html = await fetchHtml(stub.externalUrl, 25000);
    const parsed = parseDetailPageHtml(html, stub.externalUrl, stub.platform, stub);
    return parsed;
  } catch {
    if (!stub.title || !stub.startDate) return null;
    // Detay sayfası okunamadı: konum yalnızca başlık/liste URL'sinden çıkarılabilir.
    let listingCity = '';
    try {
      listingCity =
        stub.platform === 'BUBILET'
          ? (new URL(stub.externalUrl).pathname.split('/').filter(Boolean)[0] ?? '')
          : '';
    } catch { /* skip */ }
    const cityFields = cityFieldsFromEvidence([
      { source: 'page_text', value: stub.title },
      { source: 'listing_city', value: listingCity }
    ]);
    const description = stub.title;
    const { categorySlug, eventType } = mapCategory(stub.title, description);
    return {
      platform: stub.platform,
      externalId: stub.externalId,
      externalUrl: stub.externalUrl,
      title: stub.title,
      description,
      shortDescription: description.slice(0, 160),
      coverImage: stub.coverImage || '',
      gallery: [],
      ...cityFields,
      venue: '',
      address: '',
      categorySlug,
      eventType: eventType as EventType,
      startDate: stub.startDate,
      endDate: inferEventEndDate(stub.startDate),
      price: 0,
      isFree: false,  // bilinmiyor, ücretsiz saymıyoruz
      priceKnown: false,
      tags: [PLATFORM_LABELS[stub.platform], 'eksik-gorsel', 'eksik-aciklama', DETAIL_FALLBACK_TAG]
    };
  }
}


export async function enrichStubsWithDetails(
  stubs: EventStub[],
  maxDetails = 80
): Promise<{
  events: ScrapedEventRaw[];
  errors: string[];
  planned: number;
  truncated: boolean;
  skipped: number;
  fallback: number;
  failed: number;
}> {
  const unique = new Map<string, EventStub>();
  for (const s of stubs) {
    unique.set(s.externalUrl, s);
  }

  const list = [...unique.values()].slice(0, maxDetails);
  const errors: string[] = [];

  const { results, skipped } = await mapWithConcurrency(list, 4, async (stub) => {
    const event = await enrichEventFromDetailPage(stub);
    if (!event) errors.push(`Detay alınamadı: ${stub.externalUrl}`);
    return event;
  });

  const events = results.filter((e): e is ScrapedEventRaw => !!e);
  return {
    events,
    errors,
    planned: list.length,
    truncated: unique.size > list.length || skipped > 0,
    skipped,
    fallback: events.filter((e) => e.tags?.includes(DETAIL_FALLBACK_TAG)).length,
    failed: results.filter((e) => e === null).length
  };
}
