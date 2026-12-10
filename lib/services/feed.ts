import type { FeedPostStatus, FeedPostType, Prisma } from '@prisma/client';
import { paginateChronological } from '@/lib/feed/pagination';
import { isOwnHostedVideo, toSafeEmbed } from '@/lib/feed/embed';
import { prisma, ensureDbConnection, isDatabaseConfigured } from '@/lib/db/prisma';
import { uniqueSlug } from '@/lib/utils/slug';
import { DatabaseWriteBlockedError } from '@/lib/runtime/deployment-env';
import {
  DEFAULT_FEED_CATEGORIES,
  FEED_AUTHOR_NAME,
  FEED_CATEGORY_CONTENT_TYPES,
  FEED_CATEGORY_SHORT_LABELS,
  FEED_COVER_AUTO_FETCH_COOLDOWN_MS,
  FEED_COVER_FROM_SOURCE_NOT_FOUND_MESSAGE,
  FEED_COVER_REQUIRED_MESSAGE,
  FEED_FALLBACK_COVER,
  isMissingFeedCoverImage,
  type FeedAdminStatsPeriodDays
} from '@/lib/feed/constants';
export type { FeedAdminStatsPeriodDays } from '@/lib/feed/constants';
export { FEED_ADMIN_STATS_PERIODS, parseFeedAdminStatsPeriod } from '@/lib/feed/constants';
import type { FeedPostCard, FeedPostDetail } from '@/lib/feed/types';
import { applyCitySoftBoost } from '@/lib/feed/ranking';
import { sanitizeFeedTags } from '@/lib/feed/tags';
import { scoreFeedContentQuality } from '@/lib/feed/quality';
import { fetchOgImage } from '@/lib/feed/discovery/og-image';
import { generateAndUploadBrandedFeedCover } from '@/lib/feed/branded-cover';
import { assertPublishAllowed, type PublishActor } from '@/lib/feed/publish-policy';
import { assertNotUnderRecoveryReview } from '@/lib/feed/recovery/plan';
import {
  approvalFingerprint,
  mergeClientMeta,
  publishCandidateFromMeta,
  readCoverRights,
  readLicense
} from '@/lib/feed/post-meta';
import { canUseSourceImage, type NewsLicense, type NewsRights } from '@/lib/feed/news-sources';
import { normalizeCoverImageUrl } from '@/lib/images/normalize-remote-image';
import { isFirebaseStorageUploadConfigured } from '@/lib/firebase/admin-storage';

/** Kategori chip filtresi: atanmış kategori VEYA eşleşen contentType. */
function categoryFilterWhere(categorySlug: string): Prisma.FeedPostWhereInput {
  const types = FEED_CATEGORY_CONTENT_TYPES[categorySlug] ?? [];
  return {
    OR: [
      { feedCategory: { slug: categorySlug, deletedAt: null } },
      ...(types.length > 0 ? [{ contentType: { in: types } }] : [])
    ]
  };
}

function isFeedDbUnavailable(error: unknown): boolean {
  if (!isDatabaseConfigured()) return true;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: string }).code)
      : '';
  const message = error instanceof Error ? error.message : String(error);
  return (
    code === 'P2021' ||
    code === 'P2022' ||
    message.includes('feed_categories') ||
    message.includes('feed_posts') ||
    message.includes('does not exist')
  );
}

/**
 * Yayınlanmış VE gerçek kapak görseli olan haberler — herkese açık sorgularda
 * temel filtre. Görselsiz/placeholder haberler otomatik olarak gizlenir.
 * Herkese açık (indekslenebilir) haber koşulu — sayfa, liste ve sitemap aynı kapıyı kullanır.
 * Editörün onaylayıp ZAMANLADIĞI haber (status=scheduled) yayın zamanı geldiğinde
 * görünür olur (publishedAt <= şimdi); cron beklemez. Taslak/inceleme asla görünmez.
 */
export function publishedWithImageWhere(now: Date = new Date()): Prisma.FeedPostWhereInput {
  // DİKKAT (GÖREV 07.2): burada üst düzey OR/AND KULLANILMAZ. Çağıranlar bu nesneyi yayıp
  // kendi `OR` (arama, kategori, ilgili haber) anahtarlarını ekliyor; üst düzey OR olsaydı
  // ezilir ve incelemedeki/reddedilmiş haberler herkese açık yüzeylere sızardı.
  return {
    status: { in: ['published', 'scheduled'] },
    deletedAt: null,
    publishedAt: { not: null, lte: now },
    coverImage: { not: '' },
    NOT: [
      { coverImage: { contains: 'brand/logo' } },
      { coverImage: { contains: 'og-default' } },
      { coverImage: FEED_FALLBACK_COVER },
      // Zamanlanmış haber yalnızca GEÇERLİ bir editör onayı (parmak izi) taşıyorsa görünür;
      // onayı geri alınmış veya eski metadata'lı kayıtlar görünmez (GÖREV 07.1).
      {
        status: 'scheduled',
        NOT: {
          AND: [
            { aiMetadata: { path: ['approvedBy'], string_starts_with: '' } },
            { aiMetadata: { path: ['approvalFingerprint'], string_starts_with: '' } }
          ]
        }
      }
    ]
  };
}


/** Onay parmak izinin hesaplandığı alanlar (bkz. lib/feed/post-meta.ts). */
export async function computeApprovalFingerprint(postId: string): Promise<string | null> {
  const post = await prisma.feedPost.findUnique({
    where: { id: postId },
    select: {
      title: true,
      headline: true,
      summary: true,
      content: true,
      coverImage: true,
      contentType: true,
      feedCategoryId: true,
      eventId: true,
      sourceUrl: true,
      sourceName: true,
      media: { select: { type: true, url: true }, orderBy: { sortOrder: 'asc' } }
    }
  });
  return post ? approvalFingerprint(post) : null;
}

/**
 * Zamanlanmış (onaylı) bir haberin önemli alanları onaydan sonra değiştiyse onayı
 * geri alır: durum review'a döner, yayın zamanı silinir, gerekçe kaydedilir.
 * Tüm içerik değiştiren yollar (düzenleme, kapak, medya, etkinlik bağlantısı) çağırır.
 */
export async function enforceScheduledApproval(postId: string, reason: string): Promise<boolean> {
  const post = await prisma.feedPost.findUnique({
    where: { id: postId },
    select: { status: true, aiMetadata: true }
  });
  if (!post || post.status !== 'scheduled') return false;
  const meta = readAiMetadata(post.aiMetadata);
  const current = await computeApprovalFingerprint(postId);
  const valid =
    typeof meta.approvedBy === 'string' &&
    meta.approvedBy.length > 0 &&
    typeof meta.approvalFingerprint === 'string' &&
    meta.approvalFingerprint === current;
  if (valid) return false;
  const {
    approvedBy: _a,
    approvedAt: _b,
    approvalFingerprint: _c,
    scheduledFor: _d,
    ...rest
  } = meta;
  await prisma.feedPost.update({
    where: { id: postId },
    data: {
      status: 'review',
      editorialStage: 'review',
      publishedAt: null,
      aiMetadata: {
        ...rest,
        approvalRevokedAt: new Date().toISOString(),
        approvalRevokedReason: reason.slice(0, 200)
      } as Prisma.InputJsonValue
    }
  });
  return true;
}

/** Görseli eksik/placeholder olan haberler — admin panelindeki "Görsel Eksik"
 * sayaç ve filtresiyle aynı tanımı paylaşır (isMissingFeedCoverImage ile tutarlı). */
function missingImageWhere(): Prisma.FeedPostWhereInput {
  return {
    OR: [
      { coverImage: '' },
      { coverImage: { contains: 'brand/logo' } },
      { coverImage: { contains: 'og-default' } },
      { coverImage: FEED_FALLBACK_COVER }
    ]
  };
}

const postCardSelect = {
  id: true,
  slug: true,
  title: true,
  summary: true,
  coverImage: true,
  contentType: true,
  authorName: true,
  readingTimeMinutes: true,
  viewCount: true,
  likeCount: true,
  commentCount: true,
  publishedAt: true,
  isFeatured: true,
  tags: true,
  feedCategory: { select: { slug: true, name: true } },
  event: { select: { slug: true, title: true } },
  city: { select: { name: true } },
  // Video rozeti/rafı için: aynı sorguda en fazla 3 video medyası (N+1 yok).
  media: {
    where: { type: { in: ['video', 'embed', 'reel'] } },
    select: { url: true, type: true },
    orderBy: { sortOrder: 'asc' },
    take: 3
  }
} satisfies Prisma.FeedPostSelect;

function mapPostCard(row: Prisma.FeedPostGetPayload<{ select: typeof postCardSelect }>): FeedPostCard {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    coverImage: row.coverImage,
    contentType: row.contentType,
    authorName: row.authorName,
    readingTimeMinutes: row.readingTimeMinutes,
    viewCount: row.viewCount,
    likeCount: row.likeCount,
    commentCount: row.commentCount,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    isFeatured: row.isFeatured,
    categorySlug: row.feedCategory?.slug ?? null,
    categoryName: row.feedCategory?.name ?? null,
    eventSlug: row.event?.slug ?? null,
    eventTitle: row.event?.title ?? null,
    cityName: row.city?.name ?? null,
    tags: sanitizeFeedTags(row.tags),
    hasVideo: row.media.some(
      (m) => toSafeEmbed(m.url) !== null || (m.type === 'video' && isOwnHostedVideo(m.url))
    )
  };
}

/**
 * Varsayılan feed kategorilerinin var, aktif ve güncel olmasını sağlar.
 * Önce okur; yalnızca eksik ya da farklı olan kategoriye yazar (kalıcı durumda
 * sıfır yazma). Eskiden `/feed` her render'ında 6 upsert çalıştırıyordu.
 * Preview salt okunur modunda yazma engellenirse sayfa bozulmaz, atlanır.
 */
export async function ensureFeedCategories(): Promise<void> {
  if (!isDatabaseConfigured()) return;

  try {
    await ensureDbConnection();
    const existing = await prisma.feedCategory.findMany({
      where: { slug: { in: DEFAULT_FEED_CATEGORIES.map((c) => c.slug) } },
      select: { slug: true, name: true, description: true, sortOrder: true, isActive: true, deletedAt: true }
    });
    const bySlug = new Map(existing.map((row) => [row.slug, row]));
    for (const cat of DEFAULT_FEED_CATEGORIES) {
      const row = bySlug.get(cat.slug);
      if (!row) {
        await prisma.feedCategory.create({
          data: { slug: cat.slug, name: cat.name, description: cat.description, sortOrder: cat.sortOrder }
        });
        continue;
      }
      // Sıra, görünürlük ve silinme editoryal kararıdır (admin raf ayarları);
      // senkron yalnız ad/açıklamayı günceller, sırayı geri yazmaz.
      if (row.name === cat.name && row.description === cat.description) continue;
      await prisma.feedCategory.update({
        where: { slug: cat.slug },
        data: { name: cat.name, description: cat.description }
      });
    }
  } catch (error) {
    if (isFeedDbUnavailable(error)) return;
    if (error instanceof DatabaseWriteBlockedError) {
      console.warn('[feed] kategori senkronu preview salt okunur modunda atlandı');
      return;
    }
    throw error;
  }
}

export async function listPublishedFeedPosts(params: {
  cursor?: string;
  limit?: number;
  categorySlug?: string;
  contentType?: FeedPostType;
  featured?: boolean;
  /** Girişli kullanıcı — verilirse ve cursor yoksa (ilk sayfa), okunmamış
   * haberler önce, en yeniden en eskiye doğru sıralanır. Yeni haber yoksa
   * otomatik olarak kullanıcının henüz görmediği eski haberlere düşer. */
  userId?: string;
  /**
   * Soft city boost (FAZ 3): `bf_city` cookie / CityProvider adı.
   * Eşleşen şehir haberleri pencere içinde öne alınır — sert filtre değil.
   * Yalnızca ilk sayfada (cursor yokken) uygulanır.
   */
  preferredCityName?: string | null;
}): Promise<{ posts: FeedPostCard[]; nextCursor: string | null }> {
  if (!isDatabaseConfigured()) {
    return { posts: [], nextCursor: null };
  }

  try {
    await ensureDbConnection();
    const limit = Math.min(params.limit ?? 12, 24);
    const personalize = Boolean(params.userId) && !params.cursor;
    const cityBoost = Boolean(params.preferredCityName) && !params.cursor;
    const where: Prisma.FeedPostWhereInput = {
      ...publishedWithImageWhere(),
      ...(params.categorySlug ? categoryFilterWhere(params.categorySlug) : {}),
      ...(params.contentType ? { contentType: params.contentType } : {}),
      ...(params.featured ? { isFeatured: true } : {})
    };

    // Her zaman kronolojik limit+1 satır; kişiselleştirme ve şehir önceliği
    // yalnız sayfa içinde sıralar (bkz. paginateChronological).
    const rows = await prisma.feedPost.findMany({
      where,
      select: postCardSelect,
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(params.cursor
        ? {
            cursor: { id: params.cursor },
            skip: 1
          }
        : {})
    });

    const cards = rows.map(mapPostCard);
    const seenIds = personalize
      ? new Set(
          (
            await prisma.feedView.findMany({
              where: { userId: params.userId, postId: { in: rows.map((r) => r.id) } },
              select: { postId: true }
            })
          ).map((v) => v.postId)
        )
      : null;

    return paginateChronological(cards, limit, (page) => {
      if (seenIds) {
        const unseen = page.filter((r) => !seenIds.has(r.id));
        const seen = page.filter((r) => seenIds.has(r.id));
        return [
          ...applyCitySoftBoost(unseen, params.preferredCityName),
          ...applyCitySoftBoost(seen, params.preferredCityName)
        ];
      }
      return cityBoost ? applyCitySoftBoost(page, params.preferredCityName) : page;
    });
  } catch (error) {
    if (isFeedDbUnavailable(error)) {
      return { posts: [], nextCursor: null };
    }
    throw error;
  }
}

/**
 * Ana sayfa rafları için havuz: son yayınlanan haberler (tek sorgu, yayın kapısı).
 * Kategoriye göre gruplama bellekte yapılır (`buildFeedHomeSections`); kategori
 * başına ayrı sorgu yok.
 */
export async function listFeedRailPool(limit = 60): Promise<FeedPostCard[]> {
  if (!isDatabaseConfigured()) return [];
  try {
    await ensureDbConnection();
    const rows = await prisma.feedPost.findMany({
      where: publishedWithImageWhere(),
      select: postCardSelect,
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(limit, 120)
    });
    return rows.map(mapPostCard);
  } catch (error) {
    if (isFeedDbUnavailable(error)) return [];
    throw error;
  }
}

/** Video rafı: izinli oynatıcıda videosu olan yayınlanmış haberler (yayın kapısı + medya filtresi). */
export async function listFeedVideoPosts(limit = 8): Promise<FeedPostCard[]> {
  if (!isDatabaseConfigured()) return [];
  try {
    await ensureDbConnection();
    const rows = await prisma.feedPost.findMany({
      where: {
        ...publishedWithImageWhere(),
        media: { some: { type: { in: ['video', 'embed', 'reel'] } } }
      },
      select: postCardSelect,
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(limit * 2, 40)
    });
    // Medya var ama izinli oynatıcıda değilse video sayılmaz.
    return rows.map(mapPostCard).filter((p) => p.hasVideo).slice(0, limit);
  } catch (error) {
    if (isFeedDbUnavailable(error)) return [];
    throw error;
  }
}

export async function getTrendingFeedPosts(
  limit = 6,
  preferredCityName?: string | null
): Promise<FeedPostCard[]> {
  if (!isDatabaseConfigured()) return [];

  try {
    await ensureDbConnection();
    const take = Math.min(Math.max(limit * 2, limit), 16);
    const rows = await prisma.feedPost.findMany({
      where: publishedWithImageWhere(),
      select: postCardSelect,
      orderBy: [{ trendingScore: 'desc' }, { viewCount: 'desc' }],
      take
    });
    // Trend: önce kalite (özet + okuma), sonra şehir soft boost — soft boost sırayı korur
    const qualityRanked = [...rows.map(mapPostCard)].sort((a, b) => {
      const qa = scoreFeedContentQuality({
        coverImage: a.coverImage,
        summary: a.summary,
        readingTimeMinutes: a.readingTimeMinutes
      }).score;
      const qb = scoreFeedContentQuality({
        coverImage: b.coverImage,
        summary: b.summary,
        readingTimeMinutes: b.readingTimeMinutes
      }).score;
      if (qb !== qa) return qb - qa;
      return (b.viewCount ?? 0) - (a.viewCount ?? 0);
    });
    return applyCitySoftBoost(qualityRanked, preferredCityName).slice(0, limit);
  } catch (error) {
    if (isFeedDbUnavailable(error)) return [];
    throw error;
  }
}

/** En az bir yayınlanmış+görselli haberi olan kategorileri döner.
 * Sayaç kategori ataması VEYA eşleşen contentType üzerinden hesaplanır. */
export async function listFeedCategoriesWithPosts(): Promise<
  Array<{ slug: string; name: string; shortName: string; count: number }>
> {
  if (!isDatabaseConfigured()) return [];

  try {
    await ensureDbConnection();
    const categories = await prisma.feedCategory.findMany({
      where: { deletedAt: null, isActive: true },
      select: { slug: true, name: true },
      orderBy: { sortOrder: 'asc' }
    });

    const counts = await Promise.all(
      categories.map((cat) =>
        prisma.feedPost.count({
          where: { AND: [publishedWithImageWhere(), categoryFilterWhere(cat.slug)] }
        })
      )
    );

    return categories
      .map((cat, i) => ({
        slug: cat.slug,
        name: cat.name,
        shortName: FEED_CATEGORY_SHORT_LABELS[cat.slug] ?? cat.name,
        count: counts[i] ?? 0
      }))
      .filter((cat) => cat.count > 0);
  } catch (error) {
    if (isFeedDbUnavailable(error)) return [];
    throw error;
  }
}

export async function getFeedPostBySlug(slug: string): Promise<FeedPostDetail | null> {
  if (!isDatabaseConfigured()) return null;

  try {
    await ensureDbConnection();
    const row = await prisma.feedPost.findFirst({
      where: { slug, ...publishedWithImageWhere() },
      include: {
        feedCategory: { select: { slug: true, name: true } },
        event: {
          select: {
            id: true,
            slug: true,
            title: true,
            listingType: true,
            ticketTypes: { where: { deletedAt: null, status: 'active' }, select: { id: true }, take: 1 }
          }
        },
        organizer: { select: { slug: true, name: true } },
        city: { select: { name: true } },
        venue: { select: { name: true, slug: true, deletedAt: true } },
        media: { orderBy: { sortOrder: 'asc' } }
      }
    });
    if (!row) return null;

    const meta = readAiMetadata(row.aiMetadata);
    const matchedArtistIds = Array.isArray(meta.matchedArtistIds)
      ? (meta.matchedArtistIds as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 10)
      : [];
    const [relatedPosts, artists] = await Promise.all([
      getRelatedFeedPosts({
        id: row.id,
        feedCategoryId: row.feedCategoryId,
        contentType: row.contentType
      }),
      matchedArtistIds.length > 0
        ? prisma.artist.findMany({
            where: { id: { in: matchedArtistIds }, deletedAt: null },
            select: { id: true, slug: true, name: true }
          })
        : Promise.resolve([])
    ]);

    return {
      ...mapPostCard({
        ...row,
        feedCategory: row.feedCategory,
        event: row.event ? { slug: row.event.slug, title: row.event.title } : null,
        city: row.city
      }),
      headline: row.headline,
      content: row.content,
      excerpt: row.excerpt,
      sourceUrl: row.sourceUrl,
      sourceName: row.sourceName,
      sourceAttribution: row.sourceAttribution,
      bookmarkCount: row.bookmarkCount,
      shareCount: row.shareCount,
      artistName: row.artistName,
      organizerSlug: row.organizer?.slug ?? null,
      organizerName: row.organizer?.name ?? null,
      venueName: row.venue?.name ?? null,
      venueSlug: row.venue && !row.venue.deletedAt ? row.venue.slug : null,
      artists: artists.map((a) => ({ id: a.id, slug: a.slug, name: a.name })),
      eventId: row.event?.id ?? null,
      eventHasTickets: Boolean(row.event?.ticketTypes.length),
      updatedAt: row.updatedAt.toISOString(),
      media: row.media.map((m) => ({
        id: m.id,
        type: m.type,
        url: m.url,
        thumbnail: m.thumbnail,
        alt: m.alt,
        caption: m.caption
      })),
      relatedPosts,
      editorial: (() => {
        const m = readAiMetadata(row.aiMetadata);
        return {
          aiAssisted: Boolean(row.aiProvider),
          editorApproved: typeof m.approvedBy === 'string' && m.approvedBy.length > 0,
          lastUpdateAt: typeof m.lastUpdateAt === 'string' ? m.lastUpdateAt : null
        };
      })(),
      seo: (row.seo as {
        title?: string;
        description?: string;
        keywords?: string[] | string;
      }) ?? {}
    };
  } catch (error) {
    if (isFeedDbUnavailable(error)) return null;
    throw error;
  }
}

/** Aynı kategori tercih, yoksa aynı contentType, kalanı kapaklı güncel yayınlar — en fazla 3. */
async function getRelatedFeedPosts(params: {
  id: string;
  feedCategoryId: string | null;
  contentType: FeedPostType;
}): Promise<FeedPostCard[]> {
  const limit = 3;
  const exclude = new Set<string>([params.id]);
  const collected: Prisma.FeedPostGetPayload<{ select: typeof postCardSelect }>[] = [];

  const append = async (whereExtra: Prisma.FeedPostWhereInput) => {
    if (collected.length >= limit) return;
    const rows = await prisma.feedPost.findMany({
      where: {
        ...publishedWithImageWhere(),
        id: { notIn: [...exclude] },
        ...whereExtra
      },
      select: postCardSelect,
      orderBy: { publishedAt: 'desc' },
      take: limit - collected.length
    });
    for (const row of rows) {
      exclude.add(row.id);
      collected.push(row);
    }
  };

  if (params.feedCategoryId) {
    await append({ feedCategoryId: params.feedCategoryId });
  }
  await append({ contentType: params.contentType });
  await append({});

  return collected.map(mapPostCard);
}

/**
 * Haber görüntülenmesi. Ziyaretçi tarayıcısından `POST /api/feed/[id]/view` ile
 * çağrılır ve istek içinde BEKLENİR. ISR render'ı içinde `void` ile çağırmayın:
 * yanıt sonrası dondurulan instance'ta P2024/P1017 üretiyordu ve sayaç yalnızca
 * sayfa yeniden üretildiğinde artıyordu.
 */
export async function recordFeedView(postId: string, userId?: string, ipHash?: string): Promise<void> {
  if (!isDatabaseConfigured()) return;

  try {
    // Yalnızca yayındaki habere sayaç yazılır; olmayan/yayından kalkmış id
    // için FK hatası yerine sessizce çıkılır.
    const updated = await prisma.feedPost.updateMany({
      where: { id: postId, ...publishedWithImageWhere() },
      data: { viewCount: { increment: 1 }, trendingScore: { increment: 0.1 } }
    });
    if (updated.count === 0) return;
    await prisma.feedView.create({
      data: { postId, userId: userId ?? null, ipHash: ipHash ?? null }
    });
  } catch (error) {
    if (isFeedDbUnavailable(error)) return;
    throw error;
  }
}

/** Makale içi etkinlik CTA tıklaması — hafif sayaç (BI değil). */
export async function recordFeedCtaClick(postId: string): Promise<void> {
  if (!isDatabaseConfigured()) return;

  try {
    await ensureDbConnection();
    const exists = await prisma.feedPost.findFirst({
      where: { id: postId, ...publishedWithImageWhere() },
      select: { id: true }
    });
    if (!exists) return;
    await prisma.feedPost.update({
      where: { id: postId },
      data: { ctaClickCount: { increment: 1 }, trendingScore: { increment: 0.25 } }
    });
  } catch (error) {
    if (isFeedDbUnavailable(error)) return;
    throw error;
  }
}

export type PullCoverFromSourceResult =
  | { ok: true; coverImage: string; message: string }
  | { ok: false; message: string; reason?: 'not_found' | 'cooldown' | 'no_source' | 'missing_post' | 'normalize_failed' | 'rights' };

export type BrandedCoverResult =
  | { ok: true; coverImage: string; message: string }
  | { ok: false; message: string };

function safeHost(url: string | null | undefined): string {
  try {
    return url ? new URL(url).hostname : '';
  } catch {
    return '';
  }
}

function readAiMetadata(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>) };
  }
  return {};
}

async function stampCoverFetchAttempt(
  postId: string,
  existingMeta: Record<string, unknown>,
  extra: Record<string, unknown> = {}
): Promise<void> {
  await prisma.feedPost.update({
    where: { id: postId },
    data: {
      aiMetadata: {
        ...existingMeta,
        lastCoverFetchAt: new Date().toISOString(),
        ...extra
      } as Prisma.InputJsonValue
    }
  });
}

/**
 * sourceUrl üzerinden og:image çeker, normalize eder ve kapak olarak yazar.
 * Bulunamazsa review’da bırakır — asla placeholder ile yayınlamaz.
 * `force: false` (varsayılan ingest): cooldown içinde tekrar denemez.
 */
export async function pullCoverFromSource(
  postId: string,
  options?: { force?: boolean }
): Promise<PullCoverFromSourceResult> {
  await ensureDbConnection();
  const force = options?.force === true;
  const post = await prisma.feedPost.findFirst({
    where: { id: postId, deletedAt: null },
    select: { id: true, sourceUrl: true, coverImage: true, aiMetadata: true }
  });
  if (!post) {
    return { ok: false, message: 'Haber bulunamadı', reason: 'missing_post' };
  }
  if (!post.sourceUrl?.trim()) {
    return { ok: false, message: 'Kaynak URL yok — kapak çekilemez.', reason: 'no_source' };
  }

  if (!force && !isMissingFeedCoverImage(post.coverImage)) {
    return { ok: true, coverImage: post.coverImage, message: 'Kapak zaten mevcut.' };
  }

  const meta = readAiMetadata(post.aiMetadata);
  // Görsel hakkı: kaynağın og:image'ı yalnızca izinli sınıflarda kopyalanır.
  // İzin sınıfı açıkça kayıtlı değilse yalnızca BiletFeed'in kendi sayfaları kabul edilir.
  const explicitLicense = typeof meta.sourceLicense === 'string' ? (meta.sourceLicense as NewsLicense) : null;
  const ownSource = /(^|\.)biletfeed\.com$/i.test(safeHost(post.sourceUrl));
  const license: NewsLicense = explicitLicense ?? (ownSource ? 'owned' : 'unverified');
  const storedRights =
    meta.sourceRights && typeof meta.sourceRights === 'object' && !Array.isArray(meta.sourceRights)
      ? (meta.sourceRights as Partial<NewsRights>)
      : null;
  if (!canUseSourceImage({ license, rights: storedRights })) {
    return {
      ok: false,
      message:
        'Bu kaynağın görselini kullanma izni doğrulanmadı. Marka kapağı üretin veya hakları size ait bir görsel yükleyin.',
      reason: 'rights'
    };
  }
  if (!force) {
    const lastRaw = meta.lastCoverFetchAt;
    const lastMs = typeof lastRaw === 'string' ? Date.parse(lastRaw) : NaN;
    if (Number.isFinite(lastMs) && Date.now() - lastMs < FEED_COVER_AUTO_FETCH_COOLDOWN_MS) {
      return {
        ok: false,
        message: 'Kapak yakın zamanda denenmiş; tekrar için bekleyin veya manuel çekin.',
        reason: 'cooldown'
      };
    }
  }

  const raw = await fetchOgImage(post.sourceUrl);
  if (!raw) {
    await stampCoverFetchAttempt(post.id, meta, { lastCoverFetchOk: false });
    return {
      ok: false,
      message: FEED_COVER_FROM_SOURCE_NOT_FOUND_MESSAGE,
      reason: 'not_found'
    };
  }

  const normalized = await normalizeCoverImageUrl(raw, post.sourceUrl);
  if (!normalized || isMissingFeedCoverImage(normalized)) {
    await stampCoverFetchAttempt(post.id, meta, { lastCoverFetchOk: false });
    return {
      ok: false,
      message: 'Kapak adresi alındı ama işlenemedi. Manuel kapak ekleyin; kapaksız yayınlanamaz.',
      reason: 'normalize_failed'
    };
  }

  await prisma.feedPost.update({
    where: { id: post.id },
    data: {
      coverImage: normalized,
      aiMetadata: {
        ...meta,
        lastCoverFetchAt: new Date().toISOString(),
        lastCoverFetchOk: true,
        // Kaynak sayfasının og:image'ı — yalnızca izinli sınıfta buraya gelinir
        coverSource: 'source_og',
        coverRights: license === 'owned' ? 'own' : 'licensed_source'
      } as Prisma.InputJsonValue
    }
  });

  await enforceScheduledApproval(postId, 'Kapak görseli değişti');
  return { ok: true, coverImage: normalized, message: 'Kapak kaynaktan alındı ve kaydedildi.' };
}

/**
 * OG yoksa / başarısızsa Sharp ile marka kapağı üretir, Firebase’e yükler.
 * Placeholder / og-default yazmaz — yalnızca storage URL. Yayın kapısı aynı.
 */
export async function generateBrandedCoverForPost(
  postId: string,
  options?: { force?: boolean }
): Promise<BrandedCoverResult> {
  await ensureDbConnection();
  const force = options?.force === true;
  const post = await prisma.feedPost.findFirst({
    where: { id: postId, deletedAt: null },
    select: {
      id: true,
      title: true,
      coverImage: true,
      contentType: true,
      aiMetadata: true,
      feedCategory: { select: { slug: true } }
    }
  });
  if (!post) {
    return { ok: false, message: 'Haber bulunamadı' };
  }
  if (!force && !isMissingFeedCoverImage(post.coverImage)) {
    return { ok: true, coverImage: post.coverImage, message: 'Kapak zaten mevcut.' };
  }
  if (!post.title.trim()) {
    return { ok: false, message: 'Başlık yok — marka kapak üretilemez.' };
  }
  if (!isFirebaseStorageUploadConfigured()) {
    return { ok: false, message: 'Storage yapılandırılmamış — marka kapak yüklenemez.' };
  }

  const url = await generateAndUploadBrandedFeedCover({
    title: post.title,
    categorySlug: post.feedCategory?.slug ?? null,
    contentType: post.contentType
  });
  if (!url || isMissingFeedCoverImage(url)) {
    return {
      ok: false,
      message: 'Marka kapak üretilemedi. Manuel kapak ekleyin; kapaksız yayınlanamaz.'
    };
  }

  const meta = readAiMetadata(post.aiMetadata);
  await prisma.feedPost.update({
    where: { id: post.id },
    data: {
      coverImage: url,
      aiMetadata: {
        ...meta,
        lastCoverFetchAt: new Date().toISOString(),
        lastCoverFetchOk: true,
        brandedCoverAt: new Date().toISOString(),
        coverSource: 'branded',
        coverRights: 'branded'
      } as Prisma.InputJsonValue
    }
  });

  await enforceScheduledApproval(postId, 'Kapak görseli değişti');
  return { ok: true, coverImage: url, message: 'Marka kapak üretildi ve kaydedildi.' };
}

/**
 * Ingest sonrası yumuşak kapak denemesi — OG, sonra marka kapak (son çare).
 * Hata fırlatmaz, yayınlamaz, placeholder yazmaz.
 */
export async function maybeAutoCoverOnIngest(postId: string): Promise<void> {
  try {
    const pulled = await pullCoverFromSource(postId, { force: false });
    if (pulled.ok && !isMissingFeedCoverImage(pulled.coverImage)) return;
    if (pulled.ok === false && pulled.reason === 'cooldown') return;

    await generateBrandedCoverForPost(postId, { force: false });
  } catch {
    // Fail soft: incelemede kalır
  }
}

/** Herkese açık olmayan habere yeni etkileşim eklenmez (GÖREV 07.3). */
export class FeedPostNotPublicError extends Error {
  constructor() {
    super('Haber bulunamadı');
    this.name = 'FeedPostNotPublicError';
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';
}

async function assertPubliclyVisiblePost(postId: string): Promise<void> {
  const visible = await prisma.feedPost.findFirst({
    where: { id: postId, ...publishedWithImageWhere() },
    select: { id: true }
  });
  if (!visible) throw new FeedPostNotPublicError();
}

/**
 * Haber detayında oturumdaki kullanıcının beğeni/kaydetme durumu ve gerçek sayaçlar.
 * Yalnız yayın kapısından geçen haber için; aksi hâlde FeedPostNotPublicError.
 */
export async function getFeedInteractionState(
  postId: string,
  userId: string | null
): Promise<{ liked: boolean; bookmarked: boolean; likeCount: number }> {
  await ensureDbConnection();
  const post = await prisma.feedPost.findFirst({
    where: { id: postId, ...publishedWithImageWhere() },
    select: { likeCount: true }
  });
  if (!post) throw new FeedPostNotPublicError();
  if (!userId) return { liked: false, bookmarked: false, likeCount: Math.max(0, post.likeCount) };
  const [like, bookmark] = await Promise.all([
    prisma.feedLike.findUnique({ where: { postId_userId: { postId, userId } }, select: { id: true } }),
    prisma.feedBookmark.findUnique({ where: { postId_userId: { postId, userId } }, select: { id: true } })
  ]);
  return { liked: Boolean(like), bookmarked: Boolean(bookmark), likeCount: Math.max(0, post.likeCount) };
}

export const FEED_BOOKMARKS_PAGE_SIZE = 12;

/**
 * Oturum sahibinin kaydettiği haberler (sunucu tarafı sayfalı). Yalnız yayın
 * kapısından geçen haberler döner; yayından kalkmış/reddedilmiş/gelecek tarihli
 * haber kayıt üzerinden açığa çıkmaz — yalnız sayısı bildirilir (başlık yok).
 */
export async function listFeedBookmarksForUser(
  userId: string,
  page = 1,
  pageSize = FEED_BOOKMARKS_PAGE_SIZE
): Promise<{ posts: Array<FeedPostCard & { savedAt: string }>; total: number; hiddenCount: number }> {
  await ensureDbConnection();
  const visible: Prisma.FeedBookmarkWhereInput = { userId, post: publishedWithImageWhere() };
  const safePage = Math.max(1, Math.floor(page));
  const [rows, total, all] = await Promise.all([
    prisma.feedBookmark.findMany({
      where: visible,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (safePage - 1) * pageSize,
      take: pageSize,
      select: { createdAt: true, post: { select: postCardSelect } }
    }),
    prisma.feedBookmark.count({ where: visible }),
    prisma.feedBookmark.count({ where: { userId } })
  ]);
  return {
    posts: rows.map((r) => ({ ...mapPostCard(r.post), savedAt: r.createdAt.toISOString() })),
    total,
    hiddenCount: Math.max(0, all - total)
  };
}

/**
 * Kaydı kaldırır — idempotent (toggle değil): çift tıklama kaydı geri eklemez.
 * Yayından kalkmış habere ait kayıt da kaldırılabilir (kullanıcının kendi verisi).
 */
export async function removeFeedBookmark(postId: string, userId: string): Promise<{ bookmarked: false }> {
  await ensureDbConnection();
  await prisma.$transaction(async (tx) => {
    const deleted = await tx.feedBookmark.deleteMany({ where: { postId, userId } });
    if (deleted.count > 0) {
      await tx.feedPost.updateMany({
        where: { id: postId, bookmarkCount: { gt: 0 } },
        data: { bookmarkCount: { decrement: deleted.count } }
      });
    }
  });
  return { bookmarked: false };
}

export async function toggleFeedLike(postId: string, userId: string): Promise<{ liked: boolean }> {
  await ensureDbConnection();
  const existing = await prisma.feedLike.findUnique({
    where: { postId_userId: { postId, userId } }
  });

  if (existing) {
    await prisma.$transaction([
      prisma.feedLike.delete({ where: { id: existing.id } }),
      prisma.feedPost.update({
        where: { id: postId },
        data: { likeCount: { decrement: 1 } }
      })
    ]);
    return { liked: false };
  }

  await assertPubliclyVisiblePost(postId);
  try {
    await prisma.$transaction([
      prisma.feedLike.create({ data: { postId, userId } }),
      prisma.feedPost.update({
        where: { id: postId },
        data: { likeCount: { increment: 1 }, trendingScore: { increment: 1 } }
      })
    ]);
  } catch (error) {
    // Eş zamanlı ikinci istek: beğeni zaten var, sayaç bir kez arttı.
    if (isUniqueViolation(error)) return { liked: true };
    throw error;
  }
  return { liked: true };
}

export async function toggleFeedBookmark(postId: string, userId: string): Promise<{ bookmarked: boolean }> {
  await ensureDbConnection();
  const existing = await prisma.feedBookmark.findUnique({
    where: { postId_userId: { postId, userId } }
  });

  if (existing) {
    await prisma.$transaction([
      prisma.feedBookmark.delete({ where: { id: existing.id } }),
      prisma.feedPost.update({ where: { id: postId }, data: { bookmarkCount: { decrement: 1 } } })
    ]);
    return { bookmarked: false };
  }

  await assertPubliclyVisiblePost(postId);
  try {
    await prisma.$transaction([
      prisma.feedBookmark.create({ data: { postId, userId } }),
      prisma.feedPost.update({ where: { id: postId }, data: { bookmarkCount: { increment: 1 } } })
    ]);
  } catch (error) {
    if (isUniqueViolation(error)) return { bookmarked: true };
    throw error;
  }
  return { bookmarked: true };
}

export async function searchFeedPosts(
  query: string,
  options?: { limit?: number; categorySlug?: string }
): Promise<FeedPostCard[]> {
  if (!isDatabaseConfigured()) return [];

  try {
    await ensureDbConnection();
    const q = query.trim();
    if (!q) return [];
    const limit = options?.limit ?? 12;
    const categorySlug = options?.categorySlug?.trim() || undefined;

    const rows = await prisma.feedPost.findMany({
      where: {
        ...publishedWithImageWhere(),
        // Kategori koşulu da OR içerir: arama OR'u onu ezmesin diye AND ile birleştirilir
        ...(categorySlug ? { AND: [categoryFilterWhere(categorySlug)] } : {}),
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { summary: { contains: q, mode: 'insensitive' } },
          { tags: { has: q.toLowerCase() } },
          { artistName: { contains: q, mode: 'insensitive' } }
        ]
      },
      select: postCardSelect,
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: limit
    });
    return rows.map(mapPostCard);
  } catch (error) {
    if (isFeedDbUnavailable(error)) return [];
    throw error;
  }
}

export type FeedAdminTopPost = {
  id: string;
  slug: string;
  title: string;
  viewCount: number;
  ctaClickCount: number;
};

export type FeedAdminStats = {
  /** Güncel envanter — dönem filtresinden bağımsız. */
  published: number;
  inReview: number;
  queuePending: number;
  missingImages: number;
  lowQualityCount: number;
  /** Dönem: `publishedAt >= since` olan yayınlar. */
  periodDays: FeedAdminStatsPeriodDays;
  periodPublished: number;
  /**
   * Dönem içinde yayımlanan yazıların `viewCount` toplamı (tüm zaman sayacı).
   * Günlük FeedView kırılımı yok — CTA da tüm zaman `ctaClickCount`.
   */
  totalViews: number;
  totalCtaClicks: number;
  /** Sayaçların tüm zaman olduğu; listenin dönem yayınlarıyla sınırlı olduğu notu. */
  engagementNote: string;
  topByViews: FeedAdminTopPost[];
  topByCta: FeedAdminTopPost[];
};

/**
 * Admin feed analytics — tek Promise.all agregasyonu.
 * Envanter KPI’ları güncel stok; engagement top-listeleri dönem içinde
 * yayımlanan (`publishedAt`) yazılarla sınırlı, sayaçlar tüm zaman.
 */
export async function getFeedAdminStats(
  periodDays: FeedAdminStatsPeriodDays = 30
): Promise<FeedAdminStats> {
  await ensureDbConnection();
  const since = new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000);
  const periodPublishedWhere: Prisma.FeedPostWhereInput = {
    status: 'published',
    deletedAt: null,
    publishedAt: { gte: since }
  };
  const topSelect = {
    id: true,
    slug: true,
    title: true,
    viewCount: true,
    ctaClickCount: true
  } satisfies Prisma.FeedPostSelect;

  const [
    published,
    inReview,
    queuePending,
    missingImages,
    periodPublished,
    engagementSums,
    topByViews,
    topByCta,
    qualityCandidates
  ] = await Promise.all([
    prisma.feedPost.count({ where: { status: 'published', deletedAt: null } }),
    prisma.feedPost.count({ where: { status: 'review', deletedAt: null } }),
    prisma.feedEditorialQueue.count({ where: { status: 'pending' } }),
    prisma.feedPost.count({
      where: { deletedAt: null, ...missingImageWhere() }
    }),
    prisma.feedPost.count({ where: periodPublishedWhere }),
    prisma.feedPost.aggregate({
      _sum: { viewCount: true, ctaClickCount: true },
      where: periodPublishedWhere
    }),
    prisma.feedPost.findMany({
      where: periodPublishedWhere,
      orderBy: [{ viewCount: 'desc' }, { publishedAt: 'desc' }],
      take: 10,
      select: topSelect
    }),
    prisma.feedPost.findMany({
      where: {
        ...periodPublishedWhere,
        ctaClickCount: { gt: 0 }
      },
      orderBy: [{ ctaClickCount: 'desc' }, { viewCount: 'desc' }],
      take: 10,
      select: topSelect
    }),
    // Kalite skoru JS’te; admin paneliyle aynı sinyal — sınırlı pencere.
    prisma.feedPost.findMany({
      where: {
        deletedAt: null,
        status: { in: ['published', 'review'] }
      },
      select: {
        coverImage: true,
        summary: true,
        content: true,
        readingTimeMinutes: true
      },
      orderBy: [{ updatedAt: 'desc' }],
      take: 400
    })
  ]);

  let lowQualityCount = 0;
  for (const row of qualityCandidates) {
    if (
      scoreFeedContentQuality({
        content: row.content,
        coverImage: row.coverImage,
        summary: row.summary,
        readingTimeMinutes: row.readingTimeMinutes
      }).isLowQuality
    ) {
      lowQualityCount += 1;
    }
  }

  return {
    published,
    inReview,
    queuePending,
    missingImages,
    lowQualityCount,
    periodDays,
    periodPublished,
    totalViews: engagementSums._sum.viewCount ?? 0,
    totalCtaClicks: engagementSums._sum.ctaClickCount ?? 0,
    engagementNote: `Görüntülenme ve CTA: son ${periodDays} günde yayımlanan yazıların tüm zaman sayaçları (günlük kırılım yok). Yayında / incelemede / kapaksız / kalite düşük güncel envanterdir.`,
    topByViews,
    topByCta
  };
}

export async function createFeedPostFromDraft(input: {
  title: string;
  headline?: string;
  summary: string;
  content: string;
  excerpt?: string;
  contentType: FeedPostType;
  coverImage: string;
  tags?: string[];
  sourceUrl?: string;
  sourceName?: string;
  sourceAttribution?: string;
  seo?: { title?: string; description?: string; keywords?: string[] };
  aiProvider?: string;
  aiModel?: string;
  aiMetadata?: Record<string, unknown>;
  readingTimeMinutes?: number;
  eventId?: string;
  organizerId?: string;
  cityId?: string;
  venueId?: string;
  artistName?: string;
  feedCategoryId?: string;
  status?: FeedPostStatus;
  /**
   * Kapak yoksa: 'source_then_branded' (varsayılan, admin akışları) kaynağın
   * og:image'ını dener; 'branded_only' üçüncü taraf görselini HİÇ çekmez
   * (izni doğrulanmamış kaynaklar), yalnızca BiletFeed marka kapağı üretir.
   */
  coverPolicy?: 'source_then_branded' | 'branded_only';
}): Promise<{ id: string; slug: string }> {
  await ensureDbConnection();
  const slug = await uniqueSlug(input.title, async (s) => {
    const row = await prisma.feedPost.findUnique({ where: { slug: s } });
    return Boolean(row);
  });

  const data: Prisma.FeedPostUncheckedCreateInput = {
    slug,
    title: input.title,
    headline: input.headline ?? input.title,
    summary: input.summary,
    content: input.content,
    excerpt: input.excerpt ?? input.summary,
    contentType: input.contentType,
    status: input.status ?? 'review',
    editorialStage: 'review',
    coverImage: input.coverImage,
    authorName: FEED_AUTHOR_NAME,
    tags: sanitizeFeedTags(input.tags),
    sourceUrl: input.sourceUrl,
    sourceName: input.sourceName,
    sourceAttribution: input.sourceAttribution,
    seo: (input.seo ?? {}) as Prisma.InputJsonValue,
    aiProvider: input.aiProvider,
    aiModel: input.aiModel,
    ...(input.aiMetadata
      ? { aiMetadata: input.aiMetadata as Prisma.InputJsonValue }
      : {}),
    readingTimeMinutes: input.readingTimeMinutes ?? 3,
    eventId: input.eventId,
    organizerId: input.organizerId,
    cityId: input.cityId,
    venueId: input.venueId,
    artistName: input.artistName,
    feedCategoryId: input.feedCategoryId
  };

  const post = await prisma.feedPost.create({
    data,
    select: { id: true, slug: true }
  });

  if (isMissingFeedCoverImage(input.coverImage)) {
    if (input.coverPolicy === 'branded_only') {
      await generateBrandedCoverForPost(post.id, { force: false }).catch(() => null);
    } else if (input.sourceUrl?.trim()) {
      await maybeAutoCoverOnIngest(post.id);
    }
  }

  return post;
}

/**
 * Yayın. Editoryal onay atlanamaz: `actor` admin ise yayın onaydır ve kimlik
 * kaydedilir; otomasyon ise `assertPublishAllowed` (opt-in + production +
 * kaynak sınıfı + olgu kontrolü + kapak hakkı) kapısından geçmelidir.
 */
export async function publishFeedPost(postId: string, actor: PublishActor): Promise<void> {
  await ensureDbConnection();
  const existing = await prisma.feedPost.findFirst({
    where: { id: postId, deletedAt: null },
    select: { coverImage: true, isFeatured: true, aiMetadata: true, aiProvider: true }
  });
  if (!existing) throw new Error('Haber bulunamadı');
  if (isMissingFeedCoverImage(existing.coverImage)) {
    throw new Error(FEED_COVER_REQUIRED_MESSAGE);
  }
  const meta = readAiMetadata(existing.aiMetadata);
  assertNotUnderRecoveryReview(existing.aiMetadata);
  assertPublishAllowed(actor, publishCandidateFromMeta(meta, Boolean(existing.aiProvider)));
  const now = new Date();
  await prisma.feedPost.update({
    where: { id: postId },
    data: {
      status: 'published',
      editorialStage: 'publish',
      publishedAt: now,
      aiMetadata: {
        ...meta,
        ...(actor.kind === 'admin'
          ? { approvedBy: actor.uid, approvedAt: now.toISOString(), ...(actor.note ? { approvalNote: actor.note } : {}) }
          : { autoPublishedAt: now.toISOString() })
      } as Prisma.InputJsonValue
    }
  });
}

/** Admin panelde toplu seçim ile birden çok haberi tek istekte (soft-delete) siler. */
export async function bulkDeleteFeedPosts(ids: string[]): Promise<number> {
  await ensureDbConnection();
  const result = await prisma.feedPost.updateMany({
    where: { id: { in: ids }, deletedAt: null },
    data: { deletedAt: new Date(), status: 'archived' }
  });
  return result.count;
}

/** Seçili haberlerden öne çıkarma bayrağını kaldırır (kalite / kapaksız kuyruk için). */
export async function bulkUnfeatureFeedPosts(ids: string[]): Promise<number> {
  await ensureDbConnection();
  const result = await prisma.feedPost.updateMany({
    where: { id: { in: ids }, deletedAt: null, isFeatured: true },
    data: { isFeatured: false }
  });
  return result.count;
}

/** GÖREV 07.2 — editoryal inceleme merkezi filtreleri (gerçek veriden). */
export type AdminFeedFilters = {
  /** İnceleme sınıfı (FACTUAL_RISK …), 'any' = 07.2 incelemesindeki tümü, 'rights' = görsel hakkı belirsiz, 'verified' = kontrol listesiyle doğrulanmış */
  review?: string;
  origin?: 'ai' | 'manual';
  source?: string;
  categoryId?: string;
  from?: Date;
  to?: Date;
  skip?: number;
};

export function adminFeedFilterWhere(f: AdminFeedFilters): Prisma.FeedPostWhereInput[] {
  const and: Prisma.FeedPostWhereInput[] = [];
  const review = f.review?.trim();
  if (review === 'any') {
    and.push({ aiMetadata: { path: ['editorialReview', 'reportId'], string_starts_with: '' } });
  } else if (review === 'rights') {
    and.push({
      OR: [
        { aiMetadata: { path: ['editorialReview', 'reasons'], array_contains: ['RIGHTS_UNVERIFIED'] } },
        { aiMetadata: { path: ['editorialReview', 'flags'], array_contains: ['GORSEL_HAKKI_DOGRULANMADI'] } }
      ]
    });
  } else if (review === 'verified') {
    and.push({ aiMetadata: { path: ['editorialReview', 'verification', 'by'], string_starts_with: '' } });
  } else if (review && /^[A-Z_]{3,40}$/.test(review)) {
    and.push({ aiMetadata: { path: ['editorialReview', 'class'], equals: review } });
  }
  if (f.origin === 'ai') and.push({ aiProvider: { not: null } });
  if (f.origin === 'manual') and.push({ aiProvider: null });
  if (f.source?.trim()) and.push({ sourceName: f.source.trim().slice(0, 120) });
  if (f.categoryId) and.push({ feedCategoryId: f.categoryId });
  if (f.from || f.to) {
    and.push({ publishedAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } });
  }
  return and;
}

function readEditorialReview(meta: Record<string, unknown>) {
  const r = meta.editorialReview;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const o = r as Record<string, unknown>;
  const v = o.verification && typeof o.verification === 'object' ? (o.verification as Record<string, unknown>) : null;
  return {
    reportId: String(o.reportId ?? ''),
    group: String(o.group ?? ''),
    class: String(o.class ?? ''),
    reasons: Array.isArray(o.reasons) ? (o.reasons as unknown[]).map(String) : [],
    flags: Array.isArray(o.flags) ? (o.flags as unknown[]).map(String) : [],
    decision: typeof o.decision === 'string' ? o.decision : null,
    verifiedBy: v && typeof v.by === 'string' ? v.by : null,
    verifiedAt: v && typeof v.at === 'string' ? v.at : null
  };
}

export async function listAdminFeedPosts(status?: FeedPostStatus, missingImageOnly = false, filters: AdminFeedFilters = {}) {
  await ensureDbConnection();
  const extra = adminFeedFilterWhere(filters);
  const rows = await prisma.feedPost.findMany({
    where: {
      deletedAt: null,
      ...(status ? { status } : {}),
      ...(missingImageOnly ? missingImageWhere() : {}),
      ...(extra.length ? { AND: extra } : {})
    },
    skip: Math.min(Math.max(filters.skip ?? 0, 0), 5000),
    select: {
      id: true,
      slug: true,
      title: true,
      status: true,
      contentType: true,
      coverImage: true,
      summary: true,
      content: true,
      readingTimeMinutes: true,
      viewCount: true,
      ctaClickCount: true,
      likeCount: true,
      publishedAt: true,
      createdAt: true,
      isFeatured: true,
      sourceUrl: true,
      sourceName: true,
      aiProvider: true,
      aiMetadata: true,
      reviewNotes: true
    },
    orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
    // Eksik görselli haberler eski/yayınlanmamış olabilir ve normal 100'lük
    // pencerenin dışında kalabilir — filtre aktifken daha geniş bir pencere çekilir.
    take: missingImageOnly ? 300 : 100
  });

  return rows.map(({ content, summary, readingTimeMinutes, coverImage, aiMetadata, aiProvider, ...rest }) => {
    const meta = readAiMetadata(aiMetadata);
    const fc = meta.factCheck as { ok?: boolean; issues?: Array<{ detail?: string }> } | undefined;
    const relation = meta.relation as { kind?: string; of?: string } | undefined;
    const editorial = {
      aiAssisted: Boolean(aiProvider),
      license: readLicense(meta, Boolean(aiProvider)),
      coverRights: readCoverRights(meta),
      factCheckOk: fc ? fc.ok === true : null,
      factIssues: (fc?.issues ?? []).map((i) => String(i.detail ?? '')).filter(Boolean).slice(0, 5),
      relation: relation?.kind === 'update' ? `Güncelleme: ${relation.of ?? ''}` : null,
      matchedArtistCount: Array.isArray(meta.matchedArtistIds) ? meta.matchedArtistIds.length : 0,
      suggestedEventIds: Array.isArray(meta.suggestedEventIds) ? (meta.suggestedEventIds as string[]).slice(0, 3) : [],
      approvedBy: typeof meta.approvedBy === 'string' ? meta.approvedBy : null,
      approvedAt: typeof meta.approvedAt === 'string' ? meta.approvedAt : null,
      rejectedBy: typeof meta.rejectedBy === 'string' ? meta.rejectedBy : null,
      review: readEditorialReview(meta),
      coverSource: typeof meta.coverSource === 'string' ? meta.coverSource : null,
      history: Array.isArray(meta.editorialHistory) ? (meta.editorialHistory as unknown[]).slice(-10) : []
    };
    const quality = scoreFeedContentQuality({
      content,
      summary,
      coverImage,
      readingTimeMinutes
    });
    return {
      ...rest,
      coverImage,
      summary,
      readingTimeMinutes,
      qualityLow: quality.isLowQuality,
      qualityScore: quality.score,
      editorial
    };
  });
}

export type FeedMediaInput = {
  id?: string;
  type: 'image' | 'video' | 'embed' | 'reel';
  url: string;
  thumbnail?: string | null;
  alt?: string | null;
  caption?: string | null;
};

export type AdminFeedPostEditor = {
  id: string;
  slug: string;
  title: string;
  headline: string | null;
  summary: string;
  content: string;
  contentType: FeedPostType;
  status: FeedPostStatus;
  coverImage: string;
  sourceUrl: string | null;
  tags: string[];
  isFeatured: boolean;
  feedCategoryId: string | null;
  categorySlug: string | null;
  categoryName: string | null;
  artistName: string | null;
  readingTimeMinutes: number;
  viewCount: number;
  ctaClickCount: number;
  aiProvider: string | null;
  aiModel: string | null;
  aiMetadata: Record<string, unknown>;
  seo: { title?: string; description?: string; keywords?: string[] };
  media: Array<{
    id: string;
    type: string;
    url: string;
    thumbnail: string | null;
    alt: string | null;
    caption: string | null;
    sortOrder: number;
  }>;
};

function estimateReadingMinutes(content: string): number {
  const words = content.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

export async function listFeedCategoriesForAdmin() {
  await ensureFeedCategories();
  await ensureDbConnection();
  return prisma.feedCategory.findMany({
    where: { deletedAt: null, isActive: true },
    select: { id: true, slug: true, name: true },
    orderBy: { sortOrder: 'asc' }
  });
}

export type FeedShelfSetting = { id: string; slug: string; name: string; sortOrder: number; isActive: boolean };

/** Admin raf ayarları: tüm (silinmemiş) feed kategorileri, sırayla. */
export async function listFeedShelfSettings(): Promise<FeedShelfSetting[]> {
  await ensureFeedCategories();
  await ensureDbConnection();
  return prisma.feedCategory.findMany({
    where: { deletedAt: null },
    select: { id: true, slug: true, name: true, sortOrder: true, isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }]
  });
}

/**
 * Raf sırasını ve görünürlüğünü kaydeder. `order` tüm silinmemiş kategori
 * id'lerini tam olarak içermeli (eksik/fazla/tekrar → hata); tek işlemde yazılır.
 */
export async function saveFeedShelfSettings(
  order: Array<{ id: string; isActive: boolean }>
): Promise<FeedShelfSetting[]> {
  await ensureDbConnection();
  const current = await prisma.feedCategory.findMany({ where: { deletedAt: null }, select: { id: true } });
  const ids = new Set(current.map((c) => c.id));
  const incoming = order.map((o) => o.id);
  if (incoming.length !== ids.size || new Set(incoming).size !== incoming.length || incoming.some((id) => !ids.has(id))) {
    throw new Error('Raf listesi güncel değil; sayfayı yenileyip tekrar deneyin.');
  }
  await prisma.$transaction(
    order.map((o, index) =>
      prisma.feedCategory.update({ where: { id: o.id }, data: { sortOrder: (index + 1) * 10, isActive: o.isActive } })
    )
  );
  return listFeedShelfSettings();
}

export async function getAdminFeedPostById(id: string): Promise<AdminFeedPostEditor | null> {
  await ensureDbConnection();
  // Admin route /admin/feed/[id] — slug gelirse Prisma UUID hatası vermesin
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return null;
  }
  const row = await prisma.feedPost.findFirst({
    where: { id, deletedAt: null },
    include: {
      media: { orderBy: { sortOrder: 'asc' } },
      feedCategory: { select: { slug: true, name: true } }
    }
  });
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    headline: row.headline,
    summary: row.summary,
    content: row.content,
    contentType: row.contentType,
    status: row.status,
    coverImage: row.coverImage,
    sourceUrl: row.sourceUrl,
    tags: row.tags,
    isFeatured: row.isFeatured,
    feedCategoryId: row.feedCategoryId,
    categorySlug: row.feedCategory?.slug ?? null,
    categoryName: row.feedCategory?.name ?? null,
    artistName: row.artistName,
    readingTimeMinutes: row.readingTimeMinutes,
    viewCount: row.viewCount,
    ctaClickCount: row.ctaClickCount,
    aiProvider: row.aiProvider,
    aiModel: row.aiModel,
    aiMetadata: (row.aiMetadata as Record<string, unknown>) ?? {},
    seo: (row.seo as { title?: string; description?: string; keywords?: string[] }) ?? {},
    media: row.media.map((m) => ({
      id: m.id,
      type: m.type,
      url: m.url,
      thumbnail: m.thumbnail,
      alt: m.alt,
      caption: m.caption,
      sortOrder: m.sortOrder
    }))
  };
}

async function syncFeedPostMedia(postId: string, media: FeedMediaInput[]): Promise<void> {
  await prisma.feedMedia.deleteMany({ where: { postId } });
  if (media.length === 0) return;
  await prisma.feedMedia.createMany({
    data: media.map((item, index) => ({
      postId,
      type: item.type,
      url: item.url,
      thumbnail: item.thumbnail ?? null,
      alt: item.alt ?? null,
      caption: item.caption ?? null,
      sortOrder: index,
      featured: index === 0
    }))
  });
}

export async function createManualAdminFeedPost(input: {
  title: string;
  headline?: string;
  summary: string;
  content: string;
  contentType: FeedPostType;
  coverImage: string;
  tags?: string[];
  isFeatured?: boolean;
  feedCategoryId?: string | null;
  status?: FeedPostStatus;
  media?: FeedMediaInput[];
  seo?: { title?: string; description?: string; keywords?: string[] };
  aiProvider?: string;
  aiModel?: string;
  aiMetadata?: Record<string, unknown>;
  readingTimeMinutes?: number;
  /** Yayın isteniyorsa onaylayan admin */
  actorUid?: string;
}): Promise<{ id: string; slug: string }> {
  const missingCover = isMissingFeedCoverImage(input.coverImage);
  if (missingCover && (input.status === 'published' || input.isFeatured)) {
    throw new Error(FEED_COVER_REQUIRED_MESSAGE);
  }

  const readingTimeMinutes = input.readingTimeMinutes ?? estimateReadingMinutes(input.content);
  const post = await createFeedPostFromDraft({
    title: input.title,
    headline: input.headline,
    summary: input.summary,
    content: input.content,
    contentType: input.contentType,
    coverImage: missingCover ? '' : input.coverImage,
    tags: input.tags,
    feedCategoryId: input.feedCategoryId ?? undefined,
    // Yayın yalnızca publishFeedPost kapısından (onay kaydıyla) geçer
    status: input.status === 'published' ? 'review' : (input.status ?? 'review'),
    readingTimeMinutes,
    seo: input.seo,
    aiProvider: input.aiProvider,
    aiModel: input.aiModel,
    aiMetadata: input.aiMetadata
  });

  if (input.media?.length) {
    await syncFeedPostMedia(post.id, input.media);
  }

  if (input.isFeatured && !missingCover) {
    await prisma.feedPost.update({
      where: { id: post.id },
      data: { isFeatured: true }
    });
  }

  if (input.status === 'published') {
    await publishFeedPost(post.id, { kind: 'admin', uid: input.actorUid ?? '' });
  }

  return post;
}

export async function updateAdminFeedPost(
  id: string,
  input: {
    title?: string;
    headline?: string | null;
    summary?: string;
    content?: string;
    contentType?: FeedPostType;
    coverImage?: string;
    tags?: string[];
    isFeatured?: boolean;
    feedCategoryId?: string | null;
    status?: FeedPostStatus;
    media?: FeedMediaInput[];
    seo?: { title?: string; description?: string; keywords?: string[] };
    aiProvider?: string | null;
    aiModel?: string | null;
    aiMetadata?: Record<string, unknown>;
    readingTimeMinutes?: number;
  },
  actorUid?: string
): Promise<{ slug: string }> {
  await ensureDbConnection();
  const existing = await prisma.feedPost.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new Error('Haber bulunamadı');

  const nextCover = input.coverImage !== undefined ? input.coverImage : existing.coverImage;
  const missingCover = isMissingFeedCoverImage(nextCover);
  const nextStatus = input.status ?? existing.status;
  const nextFeatured = input.isFeatured !== undefined ? input.isFeatured : existing.isFeatured;

  // Kapak kapısı: yeni yayın / öne çıkarma engellenir.
  // Kapağı olmayan eski yayında yalnızca öne çıkarmayı kaldırmak ve diğer alanları
  // güncellemek serbest (kalite backlog temizliği).
  const becomingPublished = nextStatus === 'published' && existing.status !== 'published';
  if (missingCover && (becomingPublished || nextFeatured)) {
    throw new Error(FEED_COVER_REQUIRED_MESSAGE);
  }

  const content = input.content ?? existing.content;
  const readingTimeMinutes = input.readingTimeMinutes ?? estimateReadingMinutes(content);

  const shouldPublish = input.status === 'published' && existing.status !== 'published';
  if (shouldPublish && !actorUid) {
    throw new Error('Yayın için onaylayan admin kimliği gerekli');
  }
  // 07.2 incelemesindeki haber yalnızca kontrol listeli karar ile yayına döner
  if (shouldPublish) assertNotUnderRecoveryReview(existing.aiMetadata);
  // Zamanlama yalnızca "Zamanla" işlemiyle (onay parmak izi ile) yapılır
  if (input.status === 'scheduled' && existing.status !== 'scheduled') {
    throw new Error('Zamanlamak için "Zamanla" işlemini kullanın');
  }
  // İstemciden gelen onay/yayın/izin alanlarına güvenilmez (yalnızca sunucu yazar)
  const baseMeta = mergeClientMeta(
    readAiMetadata(existing.aiMetadata),
    input.aiMetadata as Record<string, unknown> | undefined
  );
  const textChanged =
    (input.title !== undefined && input.title !== existing.title) ||
    (input.content !== undefined && input.content !== existing.content);
  // Admin'in elle verdiği kapak: kullanım hakkı editör beyanıdır (kaynak og:image değil)
  if (input.coverImage !== undefined && input.coverImage !== existing.coverImage && !isMissingFeedCoverImage(input.coverImage)) {
    baseMeta.coverSource = 'admin';
    baseMeta.coverRights = 'editor_asserted';
    baseMeta.coverSetBy = actorUid ?? null;
  }
  const nowIso = new Date().toISOString();
  const coverChanged = input.coverImage !== undefined && input.coverImage !== existing.coverImage;
  // Denetim izi: editoryal metin/kapak değişikliği damgası (07.2 — sonraki toplu işlemler ezmez)
  if (textChanged || coverChanged || (input.summary !== undefined && input.summary !== existing.summary)) {
    baseMeta.lastEditedAt = nowIso;
    baseMeta.lastEditedBy = actorUid ?? null;
  }
  const editStamped = baseMeta.lastEditedAt === nowIso;
  const nextMeta: Record<string, unknown> | null =
    shouldPublish
      ? { ...baseMeta, approvedBy: actorUid, approvedAt: nowIso }
      : existing.status === 'published' && textChanged
        ? { ...baseMeta, lastUpdateAt: nowIso, lastUpdateBy: actorUid ?? null }
        : input.aiMetadata !== undefined || baseMeta.coverSource === 'admin' || editStamped
          ? baseMeta
          : null;

  const data: Prisma.FeedPostUncheckedUpdateInput = {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.headline !== undefined ? { headline: input.headline } : {}),
    ...(input.summary !== undefined ? { summary: input.summary } : {}),
    ...(input.content !== undefined ? { content: input.content, excerpt: input.content.slice(0, 280) } : {}),
    ...(input.contentType !== undefined ? { contentType: input.contentType } : {}),
    ...(input.coverImage !== undefined
      ? { coverImage: isMissingFeedCoverImage(input.coverImage) ? '' : input.coverImage }
      : {}),
    ...(input.tags !== undefined ? { tags: sanitizeFeedTags(input.tags) } : {}),
    ...(input.isFeatured !== undefined ? { isFeatured: input.isFeatured } : {}),
    ...(input.feedCategoryId !== undefined ? { feedCategoryId: input.feedCategoryId } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.seo !== undefined ? { seo: input.seo as Prisma.InputJsonValue } : {}),
    ...(input.aiProvider !== undefined ? { aiProvider: input.aiProvider } : {}),
    ...(input.aiModel !== undefined ? { aiModel: input.aiModel } : {}),
    ...(nextMeta ? { aiMetadata: nextMeta as Prisma.InputJsonValue } : {}),
    readingTimeMinutes,
    ...(shouldPublish
      ? { publishedAt: new Date(), editorialStage: 'publish' as const }
      : {})
  };

  await prisma.feedPost.update({
    where: { id },
    data
  });

  if (input.media !== undefined) {
    // (medya senkronundan sonra aşağıda onay parmak izi yeniden doğrulanır)
    await syncFeedPostMedia(id, input.media);
  }

  const after = await prisma.feedPost.findUnique({
    where: { id },
    select: { slug: true, coverImage: true, sourceUrl: true }
  });
  if (after?.sourceUrl?.trim() && isMissingFeedCoverImage(after.coverImage)) {
    await maybeAutoCoverOnIngest(id);
  }
  await enforceScheduledApproval(id, 'Onaydan sonra düzenlendi');

  return { slug: after!.slug };
}
