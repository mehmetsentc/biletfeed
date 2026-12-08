import { createHash } from 'crypto';
import type { Prisma, ScrapeRunStatus } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { dedupeEventsWithAi } from '@/lib/scraper/ai/dedupe-events';
import { isScraperAiReady } from '@/lib/scraper/ai/config';
import { recategorizePublishedEvents } from '@/lib/scraper/recategorize-events';
import { editPendingEventsWithAi } from '@/lib/scraper/ai/edit-events';
import { isPlaceholderImage } from '@/lib/scraper/image-utils';
import {
  buildDedupeHash,
  normalizeVenue,
  shouldReplaceExternalSource,
  slugifyExternal
} from '@/lib/scraper/dedupe';
import { scraperAdapters } from '@/lib/scraper/platforms';
import type { ScrapedEventRaw, ScraperResult } from '@/lib/scraper/types';
import { normalizeScraperText } from '@/lib/scraper/detail-page';
import {
  summarizeValidation,
  validateScrapedEvent,
  type ValidationResult,
  type ValidationSummary
} from '@/lib/discovery/validate';
import {
  effectiveFreshnessMode,
  getImportMode,
  isScanTrustworthy,
  planStaleExternalEvents,
  type FreshnessMode,
  type FreshnessPlan,
  type ImportMode,
  type PlatformHistory,
  type PlatformScanHealth
} from '@/lib/discovery/freshness';
import { getProvinceBySlug, NON_PROVINCE_LOCATIONS } from '@/lib/discovery/provinces';
import {
  buildSessionDedupeHash,
  dedupeBatch,
  matchEvents,
  type MatchResult
} from '@/lib/discovery/dedupe-match';
import { notEndedWhere } from '@/lib/discovery/event-timing';
import { getSourceByPlatform, publishGate, runSources, type SourceRunReport } from '@/lib/discovery/sources';
import { acquireScrapeRun } from '@/lib/discovery/run-lock';
import { isDatabaseWriteBlocked } from '@/lib/runtime/deployment-env';

const AGGREGATOR_ORG_SLUG = 'biletfeed-aggregator';
const AGGREGATOR_USER_EMAIL = 'aggregator@biletfeed.local';

interface SyncStats {
  totalFetched: number;
  totalCreated: number;
  totalUpdated: number;
  totalSkipped: number;
  totalDeduped: number;
  errors: string[];
  platformStats: Record<string, { fetched: number; errors: number }>;
  /** GÖREV 06 — doğrulama ve güncellik raporu (platformStats._discovery olarak saklanır) */
  discovery?: DiscoveryRunReport;
}

export interface DiscoveryRunReport {
  mode: ImportMode;
  sources: SourceRunReport[];
  validation?: ValidationSummary;
  /** Plan: ne yapılırdı / yapıldı */
  plan: Record<ImportAction, number>;
  review: Partial<Record<ReviewReason, number>>;
  reviewWritten: number;
  /** Import modunda kullanıcı yayın onayı / izin olmadığı için yazılmayan kayıt sayısı */
  approvalBlocked?: number;
  freshness?: { mode: FreshnessMode; staleCandidates: number; drafted: number; plan: FreshnessPlan['platforms'] };
}

type ImportAction =
  | 'create'
  | 'update'
  | 'touch_only'
  | 'skip_internal_duplicate'
  | 'review_duplicate_ambiguous'
  | 'merged_in_batch';

type ReviewReason =
  | 'location_unknown'
  | 'location_conflict'
  | 'duplicate_ambiguous'
  | 'stale_candidate'
  | 'validation_rejected';

interface ReviewEntry {
  sourceId: string;
  externalEventId: string;
  externalUrl?: string | null;
  title: string;
  reason: ReviewReason;
  detail: string;
  payload: Record<string, unknown>;
  candidateEventId?: string | null;
}

async function ensureAggregatorOrganizer() {
  let organizer = await prisma.organizer.findUnique({
    where: { slug: AGGREGATOR_ORG_SLUG }
  });

  if (organizer) return organizer;

  let user = await prisma.user.findUnique({
    where: { email: AGGREGATOR_USER_EMAIL }
  });

  if (!user) {
    user = await prisma.user.create({
      data: {
        firebaseUid: 'system-event-aggregator',
        email: AGGREGATOR_USER_EMAIL,
        displayName: 'Bilet Feed Aggregator',
        role: 'ROLE_ORGANIZER'
      }
    });
  }

  organizer = await prisma.organizer.create({
    data: {
      slug: AGGREGATOR_ORG_SLUG,
      name: 'Bilet Feed',
      description: 'Harici platformlardan toplanan etkinlik listeleri.',
      status: 'approved',
      verified: true,
      ownerId: user.id
    }
  });

  return organizer;
}

/** Slug → doğru Türkçe şehir adı. Bubilet URL'si yanlış şehir verse bile doğru ad kullanılır. */
const CITY_SLUG_TO_NAME: Record<string, string> = {
  istanbul: 'İstanbul', ankara: 'Ankara', izmir: 'İzmir', antalya: 'Antalya',
  bursa: 'Bursa', eskisehir: 'Eskişehir', gaziantep: 'Gaziantep', kayseri: 'Kayseri',
  samsun: 'Samsun', trabzon: 'Trabzon', kocaeli: 'Kocaeli', mersin: 'Mersin',
  konya: 'Konya', diyarbakir: 'Diyarbakır', mugla: 'Muğla', adana: 'Adana',
  balikesir: 'Balıkesir', manisa: 'Manisa', aydin: 'Aydın', tekirdag: 'Tekirdağ',
  sakarya: 'Sakarya', denizli: 'Denizli', malatya: 'Malatya', edirne: 'Edirne',
  canakkale: 'Çanakkale', hatay: 'Hatay', kahramanmaras: 'Kahramanmaraş',
  sanliurfa: 'Şanlıurfa', mardin: 'Mardin', van: 'Van', afyon: 'Afyonkarahisar',
  nevsehir: 'Nevşehir', sinop: 'Sinop', karabuk: 'Karabük', ordu: 'Ordu',
  sivas: 'Sivas', erzurum: 'Erzurum', rize: 'Rize', giresun: 'Giresun',
  yalova: 'Yalova', bolu: 'Bolu', isparta: 'Isparta', burdur: 'Burdur',
  usak: 'Uşak', kutahya: 'Kütahya', afyonkarahisar: 'Afyonkarahisar',
  // Uluslararası
  kibris: 'Kıbrıs', baku: 'Bakü', londra: 'Londra', berlin: 'Berlin',
  stuttgart: 'Stuttgart', muenchen: 'Münih', paris: 'Paris', dubai: 'Dubai',
  online: 'Online',
};

async function resolveCityId(citySlug: string, cityName: string) {
  const slug = citySlug.toLowerCase();
  // Önce slug'dan doğru ismi al; yoksa scraper'ın verdiği ismi kullan
  const resolvedName =
    getProvinceBySlug(slug)?.name || NON_PROVINCE_LOCATIONS[slug] || CITY_SLUG_TO_NAME[slug] || cityName;
  const isIntl = ['kibris','baku','londra','berlin','stuttgart','muenchen','paris','dubai'].includes(slug);

  let city = await prisma.city.findUnique({ where: { slug } });
  if (city) {
    // İsim yanlış kaydedilmişse düzelt (ör. hatay slug'u "istanbul" adıyla kaydedilmiş)
    if (city.name !== resolvedName) {
      await prisma.city.update({ where: { slug }, data: { name: resolvedName } });
    }
    return city.id;
  }

  city = await prisma.city.create({
    data: {
      slug,
      name: resolvedName,
      country: slug === 'online' ? 'Online' : isIntl ? 'Yurt Dışı' : 'Türkiye'
    }
  });
  return city.id;
}

/** Scraper slug'larına karşılık gelen Türkçe kategori adları */
const CATEGORY_NAMES: Record<string, string> = {
  muzik: 'Konser',
  festival: 'Festival',
  tiyatro: 'Tiyatro',
  spor: 'Spor',
  teknoloji: 'Workshop',
  online: 'Online',
  sanat: 'Sanat',
  komedi: 'Komedi',
  cocuk: 'Çocuk',
};

/**
 * Kaynak görseli lisanssızken kullanılacak yer tutucu: admin'in kategoriye atadığı
 * BiletFeed görseli (varsa), yoksa marka görseli. Üçüncü taraf görseli asla.
 */
export const BRAND_PLACEHOLDER_IMAGE = '/brand/favicon.png';
async function categoryPlaceholderImage(categoryId: string): Promise<string> {
  const cat = await prisma.category.findUnique({ where: { id: categoryId }, select: { image: true } });
  return pickCategoryPlaceholder(cat?.image);
}
export function pickCategoryPlaceholder(image: string | null | undefined): string {
  const img = image?.trim();
  // Yalnızca BiletFeed'in kendi yolları / depolaması (dış alan adlı görsel kabul edilmez)
  if (img && (img.startsWith('/') || img.startsWith('https://firebasestorage.googleapis.com/'))) return img;
  return BRAND_PLACEHOLDER_IMAGE;
}

async function resolveCategoryId(categorySlug: string) {
  const slug = categorySlug.toLowerCase();
  const name = CATEGORY_NAMES[slug] ?? (slug.charAt(0).toUpperCase() + slug.slice(1));
  // upsert: varsa adını düzelt (DB'de yanlış isim olabilir), yoksa oluştur
  const category = await prisma.category.upsert({
    where: { slug },
    update: { name },
    create: { slug, name }
  });
  return category.id;
}

function buildVenueSlug(citySlug: string, venueName: string): string {
  const base = normalizeVenue(venueName)
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return `${citySlug}-${base || 'mekan'}`.slice(0, 120);
}

async function resolveVenueId(
  citySlug: string,
  cityId: string,
  venueName?: string,
  address?: string
): Promise<string | null> {
  const name = venueName?.trim();
  if (!name) return null;

  const slug = buildVenueSlug(citySlug, name);
  let venue = await prisma.venue.findUnique({ where: { slug } });

  if (!venue) {
    venue = await prisma.venue.create({
      data: {
        slug,
        name,
        address: address?.trim() || name,
        cityId
      }
    });
  }

  return venue.id;
}

/** Scrape sonrası yaklaşan harici etkinlikleri ana sayfada öne çıkar */
async function promoteUpcomingExternalEvents() {
  const now = new Date();
  await prisma.event.updateMany({
    where: { listingType: 'external', deletedAt: null },
    data: { isFeatured: false, isTrending: false }
  });

  const upcoming = await prisma.event.findMany({
    where: {
      listingType: 'external',
      status: 'published',
      deletedAt: null,
      ...notEndedWhere(now)
    },
    orderBy: [{ lastScrapedAt: 'desc' }, { startDate: 'asc' }],
    take: 40,
    select: { id: true }
  });

  const featuredIds = upcoming.slice(0, 12).map((e) => e.id);
  const trendingIds = upcoming.slice(0, 24).map((e) => e.id);

  if (featuredIds.length) {
    await prisma.event.updateMany({
      where: { id: { in: featuredIds } },
      data: { isFeatured: true }
    });
  }
  if (trendingIds.length) {
    await prisma.event.updateMany({
      where: { id: { in: trendingIds } },
      data: { isTrending: true }
    });
  }
}

async function resolveCoverImage(
  raw: ScrapedEventRaw
): Promise<{ coverImage: string; tags: string[] }> {
  const tags = [...(raw.tags || [])];
  const coverImage = raw.coverImage;

  if (isPlaceholderImage(coverImage)) {
    if (!tags.includes('eksik-gorsel')) tags.push('eksik-gorsel');
    return { coverImage: '/brand/favicon.png', tags };
  }

  if (coverImage?.startsWith('http')) {
    return { coverImage, tags };
  }

  if (!tags.includes('eksik-gorsel')) tags.push('eksik-gorsel');
  return { coverImage: '/brand/favicon.png', tags };
}

async function resolveUniqueSlug(
  baseSlug: string,
  externalId: string,
  title: string
): Promise<string> {
  const taken = await prisma.event.findFirst({ where: { slug: baseSlug } });
  if (!taken) return baseSlug;

  const idSuffix = externalId.replace(/[^\w-]/g, '').slice(0, 24);
  const suffixAlreadyInSlug =
    idSuffix &&
    (baseSlug === idSuffix ||
      baseSlug.endsWith(`-${idSuffix}`) ||
      idSuffix.endsWith(`-${baseSlug}`));
  if (idSuffix && !suffixAlreadyInSlug) {
    const withId = `${baseSlug}-${idSuffix}`.slice(0, 120);
    const idTaken = await prisma.event.findFirst({ where: { slug: withId } });
    if (!idTaken) return withId;
  }

  for (let n = 2; n <= 50; n++) {
    const candidate = `${baseSlug}-${n}`.slice(0, 120);
    const exists = await prisma.event.findFirst({ where: { slug: candidate } });
    if (!exists) return candidate;
  }

  const hash = createHash('sha256')
    .update(`${baseSlug}|${externalId}|${title}`)
    .digest('hex')
    .slice(0, 8);
  return `${baseSlug.slice(0, 108)}-${hash}`.slice(0, 120);
}

/** Kaynağın içerik lisansı yoksa açıklama/görsel kopyalanmaz (yalnız bağlantı + temel bilgiler) */
/** Metin (açıklama) kullanımı: kaynağın veri kullanım izni varsa */
function isContentLicensed(raw: ScrapedEventRaw): boolean {
  return getSourceByPlatform(raw.platform)?.permission === 'granted';
}

/** Görsel kullanımı ayrı hak: yalnız açıkça `granted` ise (GÖREV 06.3) */
function isImageLicensed(raw: ScrapedEventRaw): boolean {
  const def = getSourceByPlatform(raw.platform);
  return def?.permission === 'granted' && def.legal.imageRights === 'granted';
}

/**
 * Kullanıcıya gösterilen link: doğrulanmış satış/rezervasyon linki. Yeni
 * kaynaklar `ticketUrl`'i açıkça verir (null = link yok); eski platform
 * adaptörlerinde kaynak sayfası satış sayfasıdır.
 */
function eventLinkOf(raw: ScrapedEventRaw): string | null {
  return raw.ticketUrl !== undefined ? raw.ticketUrl : raw.externalUrl || null;
}

function sourceIdOf(raw: ScrapedEventRaw): string {
  return getSourceByPlatform(raw.platform)?.id ?? raw.platform.toLowerCase();
}

interface ImportPlan {
  action: ImportAction;
  existingId?: string;
  replaceSource?: boolean;
  dedupeHash: string;
  match?: MatchResult;
}

const DAY_MS = 86400_000;

/**
 * Salt okunur karar: bu kayıt oluşturulur mu, güncellenir mi, incelemeye mi
 * gider? Dry-run ve import aynı kararı kullanır.
 */
async function planEventImport(raw: ScrapedEventRaw): Promise<ImportPlan> {
  const legacyHash = buildDedupeHash(raw.title, raw.startDate, raw.citySlug, raw.venue);
  const sessionHash = buildSessionDedupeHash(raw.title, raw.startDate, raw.citySlug, raw.venue);

  // 1) Aynı kaynak + dış kimlik → kesin eşleşme
  const sameSource = await prisma.event.findFirst({
    where: { externalPlatform: raw.platform, externalEventId: raw.externalId, deletedAt: null },
    select: { id: true, listingType: true, externalPlatform: true, startDate: true, dedupeHash: true }
  });
  if (sameSource && sameSource.listingType === 'external') {
    return { action: 'update', existingId: sameSource.id, replaceSource: true, dedupeHash: sameSource.dedupeHash ?? legacyHash };
  }

  // 2) Aynı il, ±1 gün aday etkinlikler (iç + dış)
  const candidates = await prisma.event.findMany({
    where: {
      deletedAt: null,
      city: { slug: raw.citySlug },
      startDate: { gte: new Date(raw.startDate.getTime() - DAY_MS), lte: new Date(raw.startDate.getTime() + DAY_MS) }
    },
    select: {
      id: true,
      title: true,
      startDate: true,
      listingType: true,
      externalPlatform: true,
      externalEventId: true,
      dedupeHash: true,
      venue: { select: { name: true } }
    },
    take: 200
  });

  let ambiguous: { id: string; match: MatchResult } | null = null;
  let hashTaken = false;
  for (const c of candidates) {
    if (c.dedupeHash === legacyHash) hashTaken = true;
    const m = matchEvents(
      { title: raw.title, startDate: raw.startDate, citySlug: raw.citySlug, venue: raw.venue },
      { title: c.title, startDate: c.startDate, citySlug: raw.citySlug, venue: c.venue?.name ?? null }
    );
    if (m.verdict === 'same') {
      if (c.listingType === 'internal') {
        // BiletFeed'in kendi etkinliği: asla değiştirilmez, dış kopya oluşturulmaz
        return { action: 'skip_internal_duplicate', existingId: c.id, dedupeHash: legacyHash, match: m };
      }
      const replace = shouldReplaceExternalSource(c.externalPlatform, raw.platform);
      return {
        action: replace ? 'update' : 'touch_only',
        existingId: c.id,
        replaceSource: replace,
        dedupeHash: c.dedupeHash ?? legacyHash,
        match: m
      };
    }
    if (m.verdict === 'ambiguous' && (!ambiguous || m.score > ambiguous.match.score)) {
      ambiguous = { id: c.id, match: m };
    }
  }

  if (ambiguous) {
    return { action: 'review_duplicate_ambiguous', existingId: ambiguous.id, dedupeHash: legacyHash, match: ambiguous.match };
  }

  // Aynı gün başka seans eski (gün bazlı) hash'i kullanıyorsa seans hash'i ile ayrı kayıt
  return { action: 'create', dedupeHash: hashTaken ? sessionHash : legacyHash };
}

function isMissingTableError(e: unknown): boolean {
  return !!e && typeof e === 'object' && 'code' in e && (e as { code?: string }).code === 'P2021';
}

/** event_external_sources: tek etkinlik, çok kaynak (migration yoksa sessizce atlanır) */
async function recordExternalSource(eventId: string, raw: ScrapedEventRaw, now: Date) {
  try {
    await prisma.eventExternalSource.upsert({
      where: {
        sourceId_externalEventId_sessionKey: {
          sourceId: sourceIdOf(raw),
          externalEventId: raw.externalId,
          sessionKey: raw.sessionId ?? ''
        }
      },
      update: { eventId, externalUrl: raw.externalUrl, lastSeenAt: now, status: 'active' },
      create: {
        eventId,
        sourceId: sourceIdOf(raw),
        externalEventId: raw.externalId,
        externalUrl: raw.externalUrl,
        sessionKey: raw.sessionId ?? '',
        firstSeenAt: now,
        lastSeenAt: now
      }
    });
  } catch (e) {
    if (!isMissingTableError(e)) throw e;
  }
}

async function executeEventImport(
  raw: ScrapedEventRaw,
  plan: ImportPlan,
  organizerId: string,
  stats: SyncStats
) {
  const now = new Date();

  if (plan.action === 'skip_internal_duplicate' || plan.action === 'review_duplicate_ambiguous') {
    stats.totalSkipped += 1;
    stats.totalDeduped += 1;
    return;
  }
  if (plan.action === 'touch_only' && plan.existingId) {
    stats.totalSkipped += 1;
    stats.totalDeduped += 1;
    await prisma.event.update({ where: { id: plan.existingId }, data: { lastScrapedAt: now } });
    await recordExternalSource(plan.existingId, raw, now);
    return;
  }

  const licensed = isContentLicensed(raw);
  const cityId = await resolveCityId(raw.citySlug, raw.cityName);
  const categoryId = await resolveCategoryId(raw.categorySlug);
  const venueId = await resolveVenueId(raw.citySlug, cityId, raw.venue, raw.address);
  const normalizedDescription = normalizeScraperText(raw.description);
  const normalizedTitle = normalizeScraperText(raw.title);
  // İçerik lisansı yoksa kaynağın açıklaması/görseli kopyalanmaz (telif):
  // yalnızca olgusal bilgiler + kaynağa bağlantı.
  const factual = [normalizedTitle, raw.venue, raw.cityName].filter(Boolean).join(' — ');
  const usableDescription =
    licensed &&
    normalizedDescription.length >= 40 &&
    normalizedDescription.toLowerCase() !== normalizedTitle.toLowerCase();
  const shortDescription = usableDescription
    ? raw.shortDescription || normalizedDescription.slice(0, 160)
    : factual.slice(0, 160);
  const description = usableDescription ? normalizedDescription : factual;
  const cover = isImageLicensed(raw)
    ? await resolveCoverImage(raw)
    : { coverImage: await categoryPlaceholderImage(categoryId), tags: [...(raw.tags || []), 'kaynak-gorseli-kullanilmadi'] };
  const tags = [...new Set(cover.tags)];
  if (raw.priceKnown === false && !raw.isFree && !tags.includes('fiyat-bilinmiyor')) tags.push('fiyat-bilinmiyor');
  if (raw.locationStatus === 'inferred' && !tags.includes('konum-cikarim')) tags.push('konum-cikarim');

  if (plan.action === 'update' && plan.existingId) {
    // Durum (status) ASLA burada değişmez; iptal/arsiv/yayın kararları ayrı akışlarda
    await prisma.event.update({
      where: { id: plan.existingId },
      data: {
        title: raw.title,
        description,
        shortDescription,
        coverImage: cover.coverImage,
        gallery: isImageLicensed(raw) ? raw.gallery || [] : [],
        startDate: raw.startDate,
        endDate: raw.endDate,
        basePrice: raw.price,
        isFree: raw.isFree,
        tags,
        externalPlatform: raw.platform,
        externalUrl: eventLinkOf(raw),
        externalEventId: raw.externalId,
        lastScrapedAt: now,
        cityId,
        categoryId,
        venueId
      }
    });
    await recordExternalSource(plan.existingId, raw, now);
    stats.totalUpdated += 1;
    return;
  }

  const finalSlug = await resolveUniqueSlug(
    slugifyExternal(raw.platform, raw.externalId, raw.title),
    raw.externalId,
    raw.title
  );

  const event = await prisma.event.create({
    data: {
      slug: finalSlug,
      title: raw.title,
      description,
      shortDescription,
      organizerId,
      cityId,
      categoryId,
      venueId,
      coverImage: cover.coverImage,
      gallery: isImageLicensed(raw) ? raw.gallery || [] : [],
      startDate: raw.startDate,
      endDate: raw.endDate,
      // AI aktifse pending → AI review → published; değilse direkt published.
      // Konumu doğrulanmamış kayıtlar buraya hiç gelmez (doğrulamada reddedilir).
      status: isScraperAiReady() ? 'pending' : 'published',
      eventType: raw.eventType,
      isOnline: raw.isOnline ?? false,
      isFeatured: false,
      isTrending: false,
      isFree: raw.isFree,
      basePrice: raw.price,
      currency: 'TRY',
      tags,
      listingType: 'external',
      externalPlatform: raw.platform,
      externalUrl: eventLinkOf(raw),
      externalEventId: raw.externalId,
      dedupeHash: plan.dedupeHash,
      lastScrapedAt: now
    }
  });

  // Satış/rezervasyon linki yoksa (ör. ücretsiz belediye sergisi) bilet tipi açılmaz
  if (eventLinkOf(raw)) await prisma.ticketType.create({
    data: {
      eventId: event.id,
      name: 'Harici Platform Bileti',
      type: 'general',
      price: raw.price,
      currency: 'TRY',
      quantity: 9999,
      capacity: 9999,
      saleStartDate: now,
      saleEndDate: raw.startDate,
      status: 'active'
    }
  });
  await recordExternalSource(event.id, raw, now);

  stats.totalCreated += 1;
}

function mergeScraperResult(stats: SyncStats, scraperResult: ScraperResult) {
  const key = scraperResult.platform;
  stats.platformStats[key] = stats.platformStats[key] || {
    fetched: 0,
    errors: 0
  };
  stats.platformStats[key].fetched += scraperResult.events.length;
  stats.platformStats[key].errors += scraperResult.errors.length;
  stats.totalFetched += scraperResult.events.length;
  stats.errors.push(...scraperResult.errors);
}

function reviewFromValidation(v: ValidationResult, raw: ScrapedEventRaw): ReviewEntry | null {
  const codes = v.errors.map((e) => e.code);
  let reason: ReviewReason | null = null;
  if (codes.includes('location_unverified')) {
    reason = raw.locationStatus === 'conflict' ? 'location_conflict' : 'location_unknown';
  } else if (codes.includes('city_unknown')) {
    reason = 'location_unknown';
  } else if (!codes.includes('event_past')) {
    // Geçmiş etkinlikler incelemeye değmez; diğer red nedenleri kayda alınır
    reason = 'validation_rejected';
  }
  if (!reason) return null;
  return {
    sourceId: sourceIdOf(raw),
    externalEventId: raw.externalId,
    externalUrl: raw.externalUrl,
    title: raw.title.slice(0, 300),
    reason,
    detail: v.errors.map((e) => e.message).join(' | ').slice(0, 1000),
    payload: {
      startDate: raw.startDate,
      cityName: raw.cityName,
      venue: raw.venue ?? null,
      address: raw.address ?? null,
      locationStatus: raw.locationStatus ?? null,
      locationReason: raw.locationReason ?? null,
      locationCandidates: raw.locationCandidates ?? [],
      locationEvidence: raw.locationEvidence ?? [],
      codes
    }
  };
}

/** İnceleme kuyruğuna yaz (yalnızca import modunda). Aynı kayıt tekrar görülürse sayaç artar. */
async function writeReviewItems(runId: string, items: ReviewEntry[]): Promise<number> {
  let written = 0;
  for (const it of items) {
    try {
      await prisma.discoveryReviewItem.upsert({
        where: {
          sourceId_externalEventId_reason: {
            sourceId: it.sourceId,
            externalEventId: it.externalEventId,
            reason: it.reason
          }
        },
        update: {
          runId,
          title: it.title,
          detail: it.detail,
          payload: JSON.parse(JSON.stringify(it.payload)) as Prisma.InputJsonValue,
          candidateEventId: it.candidateEventId ?? null,
          seenCount: { increment: 1 }
        },
        create: {
          runId,
          sourceId: it.sourceId,
          externalEventId: it.externalEventId,
          externalUrl: it.externalUrl ?? null,
          title: it.title,
          reason: it.reason,
          detail: it.detail,
          payload: JSON.parse(JSON.stringify(it.payload)) as Prisma.InputJsonValue,
          candidateEventId: it.candidateEventId ?? null
        }
      });
      written++;
    } catch (e) {
      if (isMissingTableError(e)) return written;
      throw e;
    }
  }
  return written;
}

/** Önceki TAM taramalar (platformStats._discovery.sources) — hacim tabanı ve kaçırılan tarama sayısı */
async function loadPlatformHistory(excludeRunId: string): Promise<Record<string, PlatformHistory>> {
  const runs = await prisma.scrapeRun.findMany({
    where: { id: { not: excludeRunId }, status: { in: ['success', 'partial'] }, finishedAt: { not: null } },
    orderBy: { startedAt: 'desc' },
    take: 20,
    select: { finishedAt: true, platformStats: true }
  });
  const history: Record<string, PlatformHistory> = {};
  for (const r of runs) {
    const d = (r.platformStats as { _discovery?: { sources?: SourceRunReport[] } } | null)?._discovery;
    for (const src of d?.sources ?? []) {
      if (!src.platform || src.outcome !== 'success' || !src.completeness?.complete) continue;
      const h = (history[src.platform] ??= { healthyRunTimes: [], healthyRunFetched: [] });
      h.healthyRunTimes.push(r.finishedAt!);
      h.healthyRunFetched.push(src.fetched);
    }
  }
  return history;
}

async function applyFreshness(
  runId: string,
  reports: SourceRunReport[],
  importMode: ImportMode,
  review: ReviewEntry[]
): Promise<NonNullable<DiscoveryRunReport['freshness']>> {
  const mode = effectiveFreshnessMode();
  if (mode === 'off') return { mode, staleCandidates: 0, drafted: 0, plan: {} };

  const now = new Date();
  const scan: Record<string, PlatformScanHealth> = {};
  for (const r of reports) {
    if (!r.platform || r.outcome === 'skipped') continue;
    scan[r.platform] = {
      outcome: r.outcome,
      complete: !!r.completeness?.complete,
      fetched: r.fetched,
      rateLimited: (r.http.errors.rate_limited ?? 0) > 0,
      timedOut: (r.http.errors.timeout ?? 0) + (r.http.errors.deadline ?? 0) > 0,
      seenExternalIds: r.completeness?.seenExternalIds ?? []
    };
  }

  const published = await prisma.event.findMany({
    where: { listingType: 'external', status: 'published', deletedAt: null, ...notEndedWhere(now) },
    select: { id: true, title: true, externalPlatform: true, externalEventId: true, externalUrl: true, lastScrapedAt: true, startDate: true, endDate: true }
  });

  // Çok kaynaklı etkinlikler: diğer kaynaklardaki son görülme
  const otherSeen = new Map<string, Date>();
  try {
    const rows = await prisma.eventExternalSource.findMany({
      where: { eventId: { in: published.map((p) => p.id) }, status: 'active' },
      select: { eventId: true, sourceId: true, lastSeenAt: true }
    });
    const byEvent = new Map(published.map((p) => [p.id, p]));
    for (const row of rows) {
      const ev = byEvent.get(row.eventId);
      const primarySource = ev?.externalPlatform ? getSourceByPlatform(ev.externalPlatform)?.id : null;
      if (row.sourceId === primarySource) continue;
      const prev = otherSeen.get(row.eventId);
      if (!prev || prev < row.lastSeenAt) otherSeen.set(row.eventId, row.lastSeenAt);
    }
  } catch (e) {
    if (!isMissingTableError(e)) throw e;
  }

  const history = await loadPlatformHistory(runId);
  const plan = planStaleExternalEvents(
    published.map((p) => ({ ...p, otherSourceLastSeenAt: otherSeen.get(p.id) ?? null })),
    scan,
    history,
    { now }
  );

  const byId = new Map(published.map((p) => [p.id, p]));
  for (const id of plan.staleIds) {
    const ev = byId.get(id)!;
    review.push({
      sourceId: ev.externalPlatform ? getSourceByPlatform(ev.externalPlatform)?.id ?? ev.externalPlatform.toLowerCase() : 'unknown',
      externalEventId: ev.externalEventId ?? id,
      externalUrl: ev.externalUrl,
      title: ev.title,
      reason: 'stale_candidate',
      detail: `Kaynakta görülmüyor (son görülme ${ev.lastScrapedAt?.toISOString() ?? 'hiç'})`,
      payload: { lastScrapedAt: ev.lastScrapedAt, startDate: ev.startDate, freshnessMode: mode },
      candidateEventId: id
    });
  }

  let drafted = 0;
  if (mode === 'apply' && importMode === 'import' && plan.staleIds.length) {
    // Silme/iptal yok: geri alınabilir taslak. Bilet/sipariş kayıtlarına dokunulmaz.
    const res = await prisma.event.updateMany({
      where: { id: { in: plan.staleIds }, listingType: 'external', status: 'published' },
      data: { status: 'draft' }
    });
    drafted = res.count;
  }
  return { mode, staleCandidates: plan.staleIds.length, drafted, plan: plan.platforms };
}

/** DB'deki kategori adlarını doğru Türkçe adlarla güncelle (yalnızca import modunda) */
async function fixCategoryNames() {
  for (const [slug, name] of Object.entries(CATEGORY_NAMES)) {
    await prisma.category.updateMany({ where: { slug }, data: { name } });
  }
}

/** Kaynak taramalarının toplam üst sınırı (route maxDuration 300 sn; DB işleri için pay bırakılır) */
const TOTAL_SOURCE_BUDGET_MS = 230_000;

export class ScrapeRunConflictError extends Error {
  constructor(public readonly runningRunId: string) {
    super(`Başka bir tarama çalışıyor (${runningRunId})`);
    this.name = 'ScrapeRunConflictError';
  }
}

export async function runEventScrapeJob(existingRunId?: string, options: { signal?: AbortSignal } = {}): Promise<{
  runId: string;
  status: ScrapeRunStatus;
  stats: SyncStats;
  skipped?: boolean;
}> {
  const importMode = getImportMode();
  const emptyStats = (): SyncStats => ({
    totalFetched: 0,
    totalCreated: 0,
    totalUpdated: 0,
    totalSkipped: 0,
    totalDeduped: 0,
    errors: [],
    platformStats: {}
  });

  // Production veritabanına bağlı Preview'da tarama çalışmaz (kaynaklara da gidilmez)
  if (isDatabaseWriteBlocked()) {
    const stats = emptyStats();
    stats.errors.push('Preview salt okunur (PREVIEW_DB_ISOLATED yok): tarama çalıştırılmadı');
    return { runId: existingRunId ?? '', status: 'failed', stats, skipped: true };
  }

  await ensureDbConnection();

  let runId: string;
  if (existingRunId) {
    runId = existingRunId;
  } else {
    const lock = await acquireScrapeRun();
    if (!lock.acquired) {
      const stats = emptyStats();
      stats.errors.push(`Başka bir tarama çalışıyor (${lock.runningRunId}); bu tetikleme atlandı`);
      return { runId: lock.runningRunId, status: 'running', stats, skipped: true };
    }
    runId = lock.runId;
  }

  const stats = emptyStats();
  const report: DiscoveryRunReport = {
    mode: importMode,
    sources: [],
    plan: {
      create: 0,
      update: 0,
      touch_only: 0,
      skip_internal_duplicate: 0,
      review_duplicate_ambiguous: 0,
      merged_in_batch: 0
    },
    review: {},
    reviewWritten: 0
  };
  stats.discovery = report;
  const review: ReviewEntry[] = [];

  let status: ScrapeRunStatus = 'success';

  try {
    // 1) Kaynaklar: sırayla, yalıtılmış, bütçeli (izinsiz kaynak çalışmaz)
    const { results, reports } = await runSources(scraperAdapters, {
      totalBudgetMs: TOTAL_SOURCE_BUDGET_MS,
      signal: options.signal
    });
    report.sources = reports;
    const allRaw: ScrapedEventRaw[] = [];
    for (const r of results) {
      mergeScraperResult(stats, r);
      allRaw.push(...r.events);
    }
    for (const rep of reports.filter((r) => r.outcome === 'skipped')) {
      stats.errors.push(`${rep.sourceId}: atlandı — ${rep.reason}`);
    }

    // 2) Doğrulama (konum, tarih, link, fiyat)
    const validations = allRaw.map((raw) => validateScrapedEvent(raw));
    const validationSummary = summarizeValidation(validations);
    report.validation = validationSummary;
    validations.forEach((v, i) => {
      if (v.valid) return;
      const entry = reviewFromValidation(v, allRaw[i]!);
      if (entry) review.push(entry);
    });
    if (validationSummary.rejected > 0) {
      stats.totalSkipped += validationSummary.rejected;
      stats.errors.push(
        `Doğrulama: ${validationSummary.rejected}/${validationSummary.checked} kayıt reddedildi (${Object.entries(validationSummary.byCode)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')})`
      );
    }

    if (importMode === 'fetch_only') {
      stats.errors.push(`Mod fetch_only: ${validationSummary.valid} geçerli kayıt; veritabanına yazılmadı`);
    } else {
      let batch = validations.filter((v) => v.valid).map((v) => v.event);
      if (importMode === 'import' && isScraperAiReady() && process.env.SCRAPER_AI_DEDUPE === 'true') {
        const before = batch.length;
        batch = await dedupeEventsWithAi(batch);
        stats.totalDeduped += Math.max(0, before - batch.length);
      }

      // 3) Çalıştırma içi tekilleştirme — seans duyarlı (farklı saat birleşmez)
      const deduped = dedupeBatch(
        batch.map((raw) => ({ ...raw, externalId: raw.externalId })),
        (cur, inc) => shouldReplaceExternalSource(cur.platform, inc.platform)
      );
      report.plan.merged_in_batch += deduped.merged.length;
      stats.totalDeduped += deduped.merged.length;
      for (const amb of deduped.ambiguous) {
        review.push({
          sourceId: sourceIdOf(amb.b),
          externalEventId: amb.b.externalId,
          externalUrl: amb.b.externalUrl,
          title: amb.b.title,
          reason: 'duplicate_ambiguous',
          detail: `Aynı çalıştırmada benzer kayıt: "${amb.a.title}" (${amb.result.reasons.join(', ')})`,
          payload: { other: { sourceId: sourceIdOf(amb.a), externalId: amb.a.externalId, title: amb.a.title } }
        });
      }

      const organizer = importMode === 'import' ? await ensureAggregatorOrganizer() : null;
      if (importMode === 'import') await fixCategoryNames();

      for (const raw of deduped.kept) {
        const plan = await planEventImport(raw);
        report.plan[plan.action] += 1;
        if (plan.action === 'review_duplicate_ambiguous') {
          review.push({
            sourceId: sourceIdOf(raw),
            externalEventId: raw.externalId,
            externalUrl: raw.externalUrl,
            title: raw.title,
            reason: 'duplicate_ambiguous',
            detail: plan.match?.reasons.join(', ') ?? '',
            payload: { startDate: raw.startDate, citySlug: raw.citySlug, venue: raw.venue ?? null, score: plan.match?.score },
            candidateEventId: plan.existingId
          });
        }
        if (importMode === 'import' && organizer) {
          // Hukuki izin + yayın yetkisi + kullanıcı onayı yoksa yazılmaz (GÖREV 06.3)
          const gate = publishGate(getSourceByPlatform(raw.platform));
          if (!gate.runnable) {
            report.approvalBlocked = (report.approvalBlocked ?? 0) + 1;
            stats.totalSkipped += 1;
            continue;
          }
          await executeEventImport(raw, plan, organizer.id, stats);
        }
      }
      // Birleşen kopyaların kaynak kaydı (import modunda)
      if (importMode === 'import') {
        for (const m of deduped.merged) {
          const primary = await prisma.event.findFirst({
            where: { externalPlatform: m.primary.platform, externalEventId: m.primary.externalId, deletedAt: null },
            select: { id: true }
          });
          if (primary) await recordExternalSource(primary.id, m.duplicate, new Date());
        }
      }

      if (importMode === 'import') {
        // AI editörü yalnızca import modunda (dry-run hiçbir şey yayınlamaz)
        if (isScraperAiReady()) {
          const aiStats = await editPendingEventsWithAi(600);
          stats.errors.push(
            `AI editor: ${aiStats.processed} işlendi, ${aiStats.approved} onaylandı, ${aiStats.rejected} reddedildi`
          );
          if (aiStats.errors.length) stats.errors.push(...aiStats.errors.slice(0, 5));
        }
        await promoteUpcomingExternalEvents();
        const recategorized = await recategorizePublishedEvents({ externalOnly: true });
        if (recategorized.updated > 0) {
          stats.errors.push(`Kategori düzeltme: ${recategorized.updated}/${recategorized.scanned} etkinlik güncellendi`);
        }
      } else {
        stats.errors.push(
          `Mod dry_run: oluşturulacak ${report.plan.create}, güncellenecek ${report.plan.update}, iç etkinlik kopyası ${report.plan.skip_internal_duplicate}, belirsiz ${report.plan.review_duplicate_ambiguous} — yazma yapılmadı`
        );
      }

      // 4) Güncellik (yalnızca tam taramalar; apply yalnız import + açık bayrak)
      report.freshness = await applyFreshness(runId, reports, importMode, review);
      if (report.freshness.staleCandidates) {
        stats.errors.push(
          `Güncellik (${report.freshness.mode}): ${report.freshness.staleCandidates} aday${report.freshness.drafted ? `, ${report.freshness.drafted} taslağa alındı` : ' — yayından kaldırma yapılmadı'}`
        );
      }
    }

    // 5) İnceleme kuyruğu
    for (const r of review) report.review[r.reason] = (report.review[r.reason] ?? 0) + 1;
    if (importMode === 'import') {
      report.reviewWritten = await writeReviewItems(runId, review);
    }

    const anyFailed = reports.some((r) => ['failed', 'timeout', 'blocked', 'partial'].includes(r.outcome));
    const anyRan = reports.some((r) => r.outcome !== 'skipped');
    if (!anyRan) status = 'failed';
    else if (reports.every((r) => r.outcome === 'skipped' || ['failed', 'timeout', 'blocked'].includes(r.outcome))) status = 'failed';
    else if (anyFailed || validationSummary.rejected > 0) status = 'partial';
  } catch (e) {
    status = 'failed';
    stats.errors.push(e instanceof Error ? e.message : String(e));
  }

  await prisma.scrapeRun.update({
    where: { id: runId },
    data: {
      status,
      finishedAt: new Date(),
      totalFetched: stats.totalFetched,
      totalCreated: stats.totalCreated,
      totalUpdated: stats.totalUpdated,
      totalSkipped: stats.totalSkipped,
      totalDeduped: stats.totalDeduped,
      errors: stats.errors.slice(0, 300),
      platformStats: JSON.parse(
        JSON.stringify({
          ...stats.platformStats,
          _discovery: {
            ...report,
            // Kimlik listeleri raporda tutulmaz (boyut); yalnız sayısı
            sources: report.sources.map((s) => ({
              ...s,
              completeness: s.completeness
                ? { ...s.completeness, seenExternalIds: undefined, seenCount: s.completeness.seenExternalIds?.length ?? 0 }
                : null
            }))
          }
        })
      ) as Prisma.InputJsonValue
    }
  });

  return { runId, status, stats };
}
