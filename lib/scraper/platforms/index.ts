import * as cheerio from 'cheerio';
import type { ExternalPlatform } from '@prisma/client';
import { extractEventsWithAi } from '@/lib/scraper/ai/extract-events';
import { isScraperAiReady } from '@/lib/scraper/ai/config';
import {
  enrichStubsWithDetails,
  type EventStub
} from '@/lib/scraper/detail-page';
import { parseScraperDateTime } from '@/lib/scraper/dates';
import { fetchHtml } from '@/lib/scraper/fetch-html';
import { parseTurkishDate } from '@/lib/scraper/normalize';
import {
  bubiletListingUrls,
  biletinoListingUrls
} from '@/lib/scraper/listing-urls';
import { extractBiletinoProductStubs } from '@/lib/scraper/platforms/biletino';
import { scrapePasso } from '@/lib/scraper/platforms/passo';
import { mapWithConcurrency } from '@/lib/discovery/http';
import type { ScrapedEventRaw, ScraperAdapter, ScraperResult } from '@/lib/scraper/types';
import { ticketmasterAdapter } from '@/lib/discovery/adapters/ticketmaster';
import { izmirOpenDataAdapter } from '@/lib/discovery/adapters/izmir';
import { PLATFORM_LABELS } from '@/lib/scraper/types';

function result(
  platform: ExternalPlatform,
  events: ScrapedEventRaw[],
  errors: string[] = []
): ScraperResult {
  return { platform, events, errors };
}

function isEventDetailUrl(url: string, platform: ExternalPlatform): boolean {
  try {
    const u = new URL(url);
    const path = u.pathname.toLowerCase();
    if (/\.(pdf|jpg|jpeg|png|svg|webp)$/i.test(path)) return false;
    if (u.hostname.startsWith('guides.')) return false;

    if (platform === 'BILETIX') {
      // Etkinlik URL formatları: /etkinlik/{ID}/TURKIYE/tr ve /etkinlik-grup/{ID}/TURKIYE/tr
      if (path.includes('/search/') || path.includes('/category/') ||
          path.includes('/static/') || path.includes('/anasayfa/') ||
          path.includes('/yardim/') || path.includes('/mekan/') ||
          path.includes('/hediyekart/') || path.includes('/cart/') ||
          path.includes('/auth/') || path.includes('/myaccount/') ||
          u.hostname.startsWith('guides.') || u.hostname.startsWith('blog.')) {
        return false;
      }
      return (
        path.includes('/etkinlik/') ||
        path.includes('/etkinlik-grup/') ||
        path.includes('/performance/')
      );
    }
    if (platform === 'BUBILET') {
      // Bubilet etkinlik URL formatı: /{city}/etkinlik/{slug}
      if (
        path.includes('/mekan/') ||
        path.includes('/etiket/') ||
        path.includes('/sayfa/') ||
        path.includes('/profil/')
      ) {
        return false;
      }
      return path.includes('/etkinlik/');
    }
    if (platform === 'BILETIMO') {
      const parts = path.split('/').filter(Boolean);
      const blocked = new Set([
        'etkinlikler',
        'istanbul-etkinlikleri',
        'ankara-etkinlikleri',
        'izmir-etkinlikleri',
        'antalya-etkinlikleri',
        'bursa-etkinlikleri'
      ]);
      if (path.includes('/sayfa/') || path.includes('/blog/')) return false;
      return parts.length >= 2 && !blocked.has(parts[parts.length - 1]!);
    }
    if (platform === 'PASSO') {
      const parts = path.split('/').filter(Boolean);
      const blocked = new Set([
        'etkinlikler', 'konserler', 'tiyatro-dansopera', 'spor',
        'festivaller', 'istanbul', 'ankara', 'izmir', 'antalya',
        'bursa', 'eskisehir', 'adana', 'gaziantep', 'kayseri',
        'konya', 'mersin', 'trabzon', 'samsun', 'bodrum', 'mugla', 'alanya'
      ]);
      if (path.includes('/sepet') || path.includes('/giris') || path.includes('/uye')) return false;
      const lastPart = parts[parts.length - 1] ?? '';
      if (blocked.has(lastPart)) return false;
      return parts.length >= 1 && (
        path.includes('/etkinlik/') ||
        path.includes('/bilet/') ||
        path.includes('/e/') ||
        /\/[a-z0-9-]+-\d+$/.test(path) ||
        (parts.length >= 2 && !blocked.has(parts[0]!))
      );
    }
    if (platform === 'BILETINO') {
      if (
        path.includes('/search/') ||
        path.includes('/city/') ||
        path.includes('/content/') ||
        path.includes('/account/') ||
        path.includes('/category/') ||
        path.includes('/giris') ||
        path.includes('/kayit') ||
        path.includes('/sepet')
      ) {
        return false;
      }
      return /\/tr\/e-[a-z0-9]+\/[^/]+\/?$/i.test(path);
    }
    return false;
  } catch {
    return false;
  }
}
function collectLinksFromHtml(
  html: string,
  baseUrl: string,
  hostPattern: RegExp,
  platform: ExternalPlatform
): string[] {
  const $ = cheerio.load(html);
  const links = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    try {
      const absolute = href.startsWith('http')
        ? href
        : new URL(href, baseUrl).href;
      if (
        hostPattern.test(absolute) &&
        absolute !== baseUrl &&
        isEventDetailUrl(absolute, platform)
      ) {
        links.add(absolute.split('#')[0]!);
      }
    } catch {
      /* skip */
    }
  });

  return [...links];
}

function mapJsonLdStubs(
  platform: ExternalPlatform,
  items: unknown[],
  baseUrl: string
): EventStub[] {
  const stubs: EventStub[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    if (row['@type'] !== 'Event' && row['@type'] !== 'MusicEvent') continue;

    const title = String(row.name || '').trim();
    if (!title) continue;

    const externalUrl = String(row.url || baseUrl).trim();
    const externalId =
      externalUrl.split('/').filter(Boolean).pop() ||
      title.slice(0, 32).replace(/\s+/g, '-');

    const startRaw = String(row.startDate || row.startTime || '');
    const startDate =
      parseScraperDateTime(startRaw) || parseTurkishDate(startRaw) || undefined;

    const image = Array.isArray(row.image)
      ? String(row.image[0] || '')
      : String(row.image || '');

    stubs.push({
      platform,
      externalId,
      externalUrl: externalUrl.startsWith('http')
        ? externalUrl
        : new URL(externalUrl, baseUrl).href,
      title,
      coverImage: image.startsWith('http') ? image : undefined,
      startDate
    });
  }

  return stubs;
}

function extractJsonLd(html: string): unknown[] {
  const $ = cheerio.load(html);
  const items: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const raw = $(el).html() || '';
      if (raw.length > 100_000) return;
      const json = JSON.parse(raw);
      if (Array.isArray(json)) items.push(...json);
      else items.push(json);
    } catch {
      /* skip */
    }
  });
  return items;
}

async function scrapePlatformWithDetails(
  platform: ExternalPlatform,
  listingUrls: string[],
  hostPattern: RegExp,
  options?: {
    aiFirst?: boolean;
    maxDetails?: number;
    maxListingPages?: number;
    concurrency?: number;
    extractStubs?: (html: string, listingUrl: string) => EventStub[];
  }
): Promise<ScraperResult> {
  const errors: string[] = [];
  const stubMap = new Map<string, EventStub>();
  const aiEventByUrl = new Map<string, ScrapedEventRaw>();

  // Kaç listing sayfası işlenecek
  const pages = options?.maxListingPages
    ? listingUrls.slice(0, options.maxListingPages)
    : listingUrls.slice(0, 24);

  // Paralel fetch için batch boyutu
  const CONCURRENCY = Math.min(8, Math.max(1, options?.concurrency ?? 4));

  async function processListingUrl(listingUrl: string): Promise<boolean> {
    try {
      const html = await fetchHtml(listingUrl);

      if (!options?.aiFirst) {
        const ld = extractJsonLd(html);
        for (const stub of mapJsonLdStubs(platform, ld, listingUrl)) {
          stubMap.set(stub.externalUrl, stub);
        }
      }

      if (options?.extractStubs) {
        for (const stub of options.extractStubs(html, listingUrl)) {
          const existing = stubMap.get(stub.externalUrl);
          stubMap.set(stub.externalUrl, existing ? { ...existing, ...stub } : stub);
        }
      }

      if (isScraperAiReady() && (options?.aiFirst || stubMap.size === 0)) {
        const ai = await extractEventsWithAi(platform, html, listingUrl);
        if (ai.events.length > 0) {
          for (const ev of ai.events) {
            aiEventByUrl.set(ev.externalUrl, ev);
            stubMap.set(ev.externalUrl, {
              platform,
              externalId: ev.externalId,
              externalUrl: ev.externalUrl,
              title: ev.title,
              coverImage: ev.coverImage,
              startDate: ev.startDate
            });
          }
          errors.push(
            `${platform}: ${listingUrl} — AI ${ai.events.length} etkinlik`
          );
        } else if (ai.error) {
          errors.push(`${platform}: AI — ${ai.error}`);
        }
      }

      for (const link of collectLinksFromHtml(html, listingUrl, hostPattern, platform)) {
        if (stubMap.has(link)) continue;
        stubMap.set(link, {
          platform,
          externalId: link.split('/').filter(Boolean).pop() || link,
          externalUrl: link
        });
      }
      return true;
    } catch (e) {
      errors.push(
        `${platform}: ${listingUrl} — ${e instanceof Error ? e.message : String(e)}`
      );
      return false;
    }
  }

  // Listing sayfalarını sınırlı eşzamanlılıkla çek (bütçe dolunca durur)
  let listingOk = 0;
  const { skipped: listingSkipped } = await mapWithConcurrency(pages, CONCURRENCY, async (url) => {
    if (await processListingUrl(url)) listingOk++;
  });
  const listingTruncated = listingUrls.length > pages.length || listingSkipped > 0;

  if (stubMap.size === 0) {
    errors.push(`${platform}: liste sayfasında etkinlik bulunamadı`);
    return {
      ...result(platform, [], errors),
      completeness: {
        listingPlanned: pages.length,
        listingOk,
        listingFailed: pages.length - listingOk,
        detailPlanned: 0,
        detailOk: 0,
        detailFallback: 0,
        truncated: listingTruncated,
        complete: false,
        seenExternalIds: []
      }
    };
  }

  const stubsForDetail = [...stubMap.values()].filter((s) =>
    isEventDetailUrl(s.externalUrl, platform)
  );

  const detail = await enrichStubsWithDetails(
    stubsForDetail.length > 0 ? stubsForDetail : [...stubMap.values()],
    options?.maxDetails ?? 80
  );
  const enriched = detail.events;
  errors.push(...detail.errors);

  const enrichedUrls = new Set(enriched.map((e) => e.externalUrl));
  for (const [url, aiEv] of aiEventByUrl) {
    if (!enrichedUrls.has(url) && aiEv.title && aiEv.startDate) {
      enriched.push(aiEv);
    }
  }

  const valid = enriched.filter(
    (e) => e.title && e.startDate && !Number.isNaN(e.startDate.getTime())
  );

  errors.push(
    `${platform}: ${stubMap.size} kaynak, ${valid.length} etkinlik işlendi`
  );

  const truncated = listingTruncated || detail.truncated;
  return {
    ...result(platform, valid, errors),
    completeness: {
      listingPlanned: pages.length,
      listingOk,
      listingFailed: pages.length - listingOk,
      detailPlanned: detail.planned,
      detailOk: detail.planned - detail.failed - detail.fallback,
      detailFallback: detail.fallback,
      truncated,
      complete: listingOk === pages.length && !truncated,
      seenExternalIds: [...stubMap.values()].map((s) => s.externalId)
    }
  };
}

/**
 * Bubilet listing sayfasındaki etiket slug'ını BiletFeed categorySlug'ına çevirir.
 * Bu etiket bilgisi, title/description text-matching'den daha güvenilirdir.
 */
const BUBILET_ETIKET_TO_CATEGORY: Record<string, string> = {
  'konser':           'muzik',
  'elektronik-muzik': 'muzik',
  'tiyatro':          'tiyatro',
  'festival':         'festival',
  'stand-up':         'komedi',
  'cocuk-aktiviteleri': 'cocuk',
  'workshop':         'teknoloji',
  'spor':             'spor',
};

/**
 * Bubilet listing sayfasından stub'ları çeker ve listing URL'sindeki
 * etiket slug'ını categoryHint olarak stub'a ekler.
 * Bu sayede detail page'i parse ederken doğru kategori garantilenir.
 */
function extractBubiletStubs(html: string, listingUrl: string): EventStub[] {
  const $ = cheerio.load(html);
  const stubs: EventStub[] = [];

  // Listing URL'sinden etiket slug'ını çek: /{city}/etiket/{slug}
  const etiketMatch = listingUrl.match(/\/etiket\/([^/?#]+)/);
  const categoryHint = etiketMatch?.[1]
    ? BUBILET_ETIKET_TO_CATEGORY[etiketMatch[1]]
    : undefined;

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    try {
      const absolute = href.startsWith('http')
        ? href
        : new URL(href, listingUrl).href;
      if (
        /bubilet\.com\.tr/i.test(absolute) &&
        isEventDetailUrl(absolute, 'BUBILET')
      ) {
        const cleanUrl = absolute.split('#')[0]!;
        const externalId = cleanUrl.split('/').filter(Boolean).pop() || cleanUrl;
        stubs.push({
          platform: 'BUBILET',
          externalId,
          externalUrl: cleanUrl,
          ...(categoryHint ? { categoryHint } : {})
        });
      }
    } catch { /* skip */ }
  });

  return stubs;
}

function envIntOptional(key: string): number | undefined {
  const raw = process.env[key]?.trim();
  if (!raw) return undefined;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function envInt(key: string, fallback: number): number {
  return envIntOptional(key) ?? fallback;
}

export const bubiletAdapter: ScraperAdapter = {
  platform: 'BUBILET',
  label: PLATFORM_LABELS.BUBILET,
  scrapeNewEvents: () =>
    scrapePlatformWithDetails(
      'BUBILET',
      bubiletListingUrls(),
      /bubilet\.com\.tr/i,
      {
        maxListingPages: envInt('SCRAPER_MAX_PAGES', 24),
        concurrency: envInt('SCRAPER_CONCURRENCY', 4),
        maxDetails: envInt('SCRAPER_MAX_DETAILS', 200),
        extractStubs: extractBubiletStubs
      }
    )
};

/** Biletimo domain satışta (HugeDomains) — devre dışı */
export const biletimoAdapter: ScraperAdapter = {
  platform: 'BILETIMO',
  label: PLATFORM_LABELS.BILETIMO,
  scrapeNewEvents: () =>
    Promise.resolve(result('BILETIMO', [], ['BILETIMO: biletimo.com alan adı satışta, scraper devre dışı']))
};

export const passoAdapter: ScraperAdapter = {
  platform: 'PASSO',
  label: PLATFORM_LABELS.PASSO,
  scrapeNewEvents: scrapePasso  // API-based scraper (Angular SPA, no HTML scraping)
};

async function scrapeBiletino(): Promise<ScraperResult> {
  try {
    const probe = await fetchHtml('https://biletino.com/tr/turkiye/', 12000);
    if (!probe || probe.length < 500) {
      return result('BILETINO', [], ['BILETINO: site yanıt vermedi veya erişilemedi']);
    }
  } catch (e) {
    return result('BILETINO', [], [
      `BILETINO: site erişilemedi — ${e instanceof Error ? e.message : String(e)}`
    ]);
  }

  return scrapePlatformWithDetails(
    'BILETINO',
    biletinoListingUrls(),
    /biletino\.com/i,
    {
      aiFirst: false,
      maxDetails: 100,
      extractStubs: extractBiletinoProductStubs
    }
  );
}

export const biletinoAdapter: ScraperAdapter = {
  platform: 'BILETINO',
  label: PLATFORM_LABELS.BILETINO,
  scrapeNewEvents: scrapeBiletino
};

/** Aktif scraper kaynakları — Biletix kaldırıldı, Biletimo domain satışta */
/**
 * Çalıştırıcıya verilen adaptörler. Hangisinin gerçekten çalışacağına
 * `sourceGate` karar verir (izin + kimlik bilgisi + teknik anahtar).
 * Resmî/izinli kaynaklar önce çalışır.
 */
export const scraperAdapters: ScraperAdapter[] = [
  izmirOpenDataAdapter,
  bubiletAdapter,
  passoAdapter,
  biletinoAdapter
];

export { SCRAPER_USER_AGENT } from '@/lib/scraper/types';
