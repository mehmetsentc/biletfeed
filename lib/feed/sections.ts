import { FEED_CATEGORY_CONTENT_TYPES, isMissingFeedCoverImage } from '@/lib/feed/constants';
import { pickFeaturedRail } from '@/lib/feed/ranking';
import type { FeedPostCard } from '@/lib/feed/types';

export type FeedRail = { slug: string; label: string; posts: FeedPostCard[] };

export type FeedHomeSections = {
  lead: FeedPostCard | null;
  featured: FeedPostCard[];
  /** Kronolojik akış (ilk sayfanın kalanı); sonraki sayfalar buna eklenir. */
  latest: FeedPostCard[];
  trend: FeedPostCard[];
  /** Yalnız gerçek, yayında haberi olan kategoriler; boş raf döndürülmez. */
  rails: FeedRail[];
  video: FeedPostCard[];
  /** Raflarda/trendde gösterilen id'ler: sonraki sayfalarda tekrar eklenmez. */
  reservedIds: string[];
};

/** Haber bu kategoriye ait mi? Atanmış kategori VEYA eşleşen içerik tipi (sunucu filtresiyle aynı kural). */
export function postMatchesFeedCategory(post: Pick<FeedPostCard, 'categorySlug' | 'contentType'>, slug: string): boolean {
  if (post.categorySlug === slug) return true;
  return (FEED_CATEGORY_CONTENT_TYPES[slug] ?? []).includes(post.contentType);
}

/**
 * Feed ana sayfası bölümleri. Kurallar:
 * - Bir haber sayfada en fazla bir kez görünür (manşet → öne çıkan → video → kategori rafları → trend → akış).
 * - Raflar yalnız verilen gerçek kategorilerden kurulur; `minPerRail` altındaki raf gösterilmez.
 * - Trend, sayfada zaten görünen haberlerle doldurulmaz (eski davranış: ilk sayfaya düşüyordu).
 */
export function buildFeedHomeSections(input: {
  firstPage: FeedPostCard[];
  trending: FeedPostCard[];
  categoryPool: FeedPostCard[];
  categories: Array<{ slug: string; label: string }>;
  videoPool?: FeedPostCard[];
  /** Admin'in öne çıkardığı yayındaki haberler (isFeatured). */
  featuredPool?: FeedPostCard[];
  perRail?: number;
  minPerRail?: number;
  trendMax?: number;
}): FeedHomeSections {
  const perRail = input.perRail ?? 4;
  const minPerRail = input.minPerRail ?? 2;
  const used = new Set<string>();
  const take = (p: FeedPostCard) => (used.has(p.id) ? false : (used.add(p.id), true));
  const hasCover = (p: FeedPostCard) => !isMissingFeedCoverImage(p.coverImage);

  const lead = input.firstPage[0] ?? null;
  if (lead) used.add(lead.id);

  // Editoryal: admin'in öne çıkardığı (isFeatured) haberler önce — ilk sayfada
  // olmasalar da; kalan yer kalite sıralamasıyla ilk sayfadan doldurulur.
  const editorial = (input.featuredPool ?? [])
    .filter((p) => p.isFeatured && hasCover(p) && !used.has(p.id))
    .slice(0, 3)
    .filter(take);
  const { featured: rankedRaw } = pickFeaturedRail(
    input.firstPage.slice(1).filter((p) => hasCover(p) && !used.has(p.id)),
    3
  );
  const featured = [...editorial, ...rankedRaw.slice(0, Math.max(0, 3 - editorial.length)).filter(take)];

  // Raflar ve video, ilk sayfanın kalanından ÖNCE yer ayırır; akış bunları atlar.
  const firstPageIds = new Set(input.firstPage.map((p) => p.id));
  // Video rafı kategori raflarından önce: video içerikleri ayrı bir formatta öne çıkar.
  const video = (input.videoPool ?? [])
    .filter((p) => p.hasVideo && hasCover(p) && !used.has(p.id) && !firstPageIds.has(p.id))
    .slice(0, perRail);
  const videoOk = video.length >= minPerRail ? video.filter(take) : [];

  const rails: FeedRail[] = [];
  for (const cat of input.categories) {
    const candidates = input.categoryPool.filter(
      (p) => !used.has(p.id) && !firstPageIds.has(p.id) && hasCover(p) && postMatchesFeedCategory(p, cat.slug)
    );
    if (candidates.length < minPerRail) continue;
    rails.push({ slug: cat.slug, label: cat.label, posts: candidates.slice(0, perRail).filter(take) });
  }


  const latest = input.firstPage.filter((p) => !used.has(p.id));
  latest.forEach((p) => used.add(p.id));

  const trend = input.trending.filter((p) => hasCover(p) && !used.has(p.id)).slice(0, input.trendMax ?? 6);
  trend.forEach((p) => used.add(p.id));

  const reservedIds = [
    ...featured,
    ...rails.flatMap((r) => r.posts),
    ...videoOk,
    ...trend,
    ...(lead ? [lead] : [])
  ].map((p) => p.id);

  return { lead, featured, latest, trend, rails, video: videoOk, reservedIds };
}
