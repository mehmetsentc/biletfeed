import { describe, expect, it } from 'vitest';
import type { FeedPostCard } from './types';
import { buildFeedHomeSections, postMatchesFeedCategory } from './sections';

let n = 0;
function card(p: Partial<FeedPostCard> = {}): FeedPostCard {
  n += 1;
  return {
    id: `id${n}`, slug: `s${n}`, title: `Haber ${n}`, summary: 'Özet metni yeterince uzun bir açıklama.',
    coverImage: `https://cdn.example.test/c${n}.jpg`, contentType: 'music_news', authorName: 'Editör',
    readingTimeMinutes: 3, viewCount: 0, likeCount: 0, commentCount: 0,
    publishedAt: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(), isFeatured: false,
    categorySlug: null, categoryName: null, eventSlug: null, eventTitle: null, cityName: null,
    tags: [], hasVideo: false, ...p
  };
}
const CATS = [
  { slug: 'konser-haberleri', label: 'Konser' },
  { slug: 'festival-haberleri', label: 'Festival' },
  { slug: 'trend-hikayeler', label: 'Trend' }
];

function allIds(s: ReturnType<typeof buildFeedHomeSections>) {
  return [
    ...(s.lead ? [s.lead.id] : []), ...s.featured.map((p) => p.id), ...s.rails.flatMap((r) => r.posts.map((p) => p.id)),
    ...s.video.map((p) => p.id), ...s.latest.map((p) => p.id), ...s.trend.map((p) => p.id)
  ];
}

describe('buildFeedHomeSections', () => {
  it('bir haber sayfada en fazla bir kez görünür', () => {
    const page = Array.from({ length: 12 }, () => card());
    const concert = Array.from({ length: 5 }, () => card({ contentType: 'concert_news' }));
    const s = buildFeedHomeSections({
      firstPage: page,
      trending: [...page.slice(0, 4), ...concert.slice(0, 2), card()],
      categoryPool: [...page, ...concert],
      categories: CATS,
      videoPool: [...concert.slice(0, 2).map((c) => ({ ...c, hasVideo: true })), card({ hasVideo: true }), card({ hasVideo: true })]
    });
    const ids = allIds(s);
    expect(new Set(ids).size).toBe(ids.length);
    expect(s.lead?.id).toBe(page[0]!.id);
  });

  it('raflar yalnız gerçek kategorilerden; yetersiz raf gösterilmez', () => {
    const s = buildFeedHomeSections({
      firstPage: [card()],
      trending: [],
      categoryPool: [card({ contentType: 'concert_news' }), card({ contentType: 'concert_news' }), card({ contentType: 'festival_news' })],
      categories: CATS
    });
    expect(s.rails.map((r) => r.slug)).toEqual(['konser-haberleri']);
    expect(s.rails[0]!.posts.every((p) => postMatchesFeedCategory(p, 'konser-haberleri'))).toBe(true);
  });

  it('trend, sayfada zaten görünen haberlerle doldurulmaz; boşsa boş kalır', () => {
    const page = Array.from({ length: 4 }, () => card());
    const s = buildFeedHomeSections({ firstPage: page, trending: page, categoryPool: [], categories: CATS });
    expect(s.trend).toEqual([]);
  });

  it('kapaksız haber raf ve videoya alınmaz; video yalnız gerçek video içeriği', () => {
    const s = buildFeedHomeSections({
      firstPage: [card()],
      trending: [],
      categoryPool: [],
      categories: CATS,
      videoPool: [card({ hasVideo: false }), card({ hasVideo: true, coverImage: '' }), card({ hasVideo: true }), card({ hasVideo: true })]
    });
    expect(s.video).toHaveLength(2);
    expect(s.video.every((p) => p.hasVideo && p.coverImage)).toBe(true);
  });

  it('reservedIds sonraki sayfalarda eklenmeyecek tüm raf/trend/öne çıkan id\'lerini içerir', () => {
    const page = Array.from({ length: 6 }, () => card());
    const extra = [card({ contentType: 'festival_news' }), card({ contentType: 'festival_news' })];
    const s = buildFeedHomeSections({ firstPage: page, trending: [card()], categoryPool: extra, categories: CATS });
    for (const p of [...s.featured, ...s.rails.flatMap((r) => r.posts), ...s.trend]) {
      expect(s.reservedIds).toContain(p.id);
    }
    for (const p of s.latest) expect(s.reservedIds).not.toContain(p.id);
  });
});

describe('editoryal öne çıkanlar', () => {
  it('isFeatured haber ilk sayfada olmasa da öne çıkanlara girer ve akışta tekrar etmez', () => {
    const page = Array.from({ length: 6 }, () => card());
    const pinned = card({ isFeatured: true });
    const notPinned = card({ isFeatured: false });
    const s = buildFeedHomeSections({ firstPage: page, trending: [], categoryPool: [], categories: CATS, featuredPool: [pinned, notPinned] });
    expect(s.featured[0]?.id).toBe(pinned.id);
    expect(s.featured.map((p) => p.id)).not.toContain(notPinned.id);
    expect(s.featured.length).toBeLessThanOrEqual(3);
    expect(s.reservedIds).toContain(pinned.id);
  });

  it('manşet öne çıkanlarda tekrar etmez', () => {
    const lead = card({ isFeatured: true });
    const s = buildFeedHomeSections({ firstPage: [lead, card()], trending: [], categoryPool: [], categories: CATS, featuredPool: [lead] });
    expect(s.featured.map((p) => p.id)).not.toContain(lead.id);
  });
});

describe('postMatchesFeedCategory', () => {
  it('atanmış kategori veya eşleşen içerik tipi', () => {
    expect(postMatchesFeedCategory({ categorySlug: 'festival-haberleri', contentType: 'music_news' }, 'festival-haberleri')).toBe(true);
    expect(postMatchesFeedCategory({ categorySlug: null, contentType: 'artist_news' }, 'muzik-haberleri')).toBe(true);
    expect(postMatchesFeedCategory({ categorySlug: null, contentType: 'artist_news' }, 'konser-haberleri')).toBe(false);
  });
});
