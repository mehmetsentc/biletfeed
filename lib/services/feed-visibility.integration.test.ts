/**
 * FAZ 5 — Feed görünürlük ve etkileşim güvenliği (gerçek PostgreSQL).
 *
 * Varsayılan `npm test` çalıştırmasında ATLANIR. Yalnız yerel/izole veritabanı:
 *   DB_INTEGRATION_URL=... DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * Onaysız (review / scheduled-onaysız / silinmiş / gelecek tarihli / kapaksız)
 * haber hiçbir herkese açık yüzeye çıkmamalı: liste, raf/video havuzu, trend,
 * detay, arama, kategoriler, site haritası, etkileşim ve sayaçlar.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const baseUrl = process.env.DB_INTEGRATION_URL;
const suite = baseUrl ? describe : describe.skip;
const P = 'it-faz5-';

suite('feed görünürlük kapısı (gerçek PostgreSQL)', () => {
  let prisma: typeof import('@/lib/db/prisma').prisma;
  let feed: typeof import('@/lib/services/feed');
  const ids: Record<string, string> = {};
  let userA = '';
  let userB = '';

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(baseUrl!) || process.env.DATABASE_URL !== baseUrl) {
      throw new Error('Entegrasyon testi yalnızca DATABASE_URL=DB_INTEGRATION_URL olan yerel veritabanında çalışır');
    }
    delete process.env.VERCEL_ENV;
    ({ prisma } = await import('@/lib/db/prisma'));
    feed = await import('@/lib/services/feed');
    await prisma.feedPost.deleteMany({ where: { slug: { startsWith: P } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: P } } });

    const now = Date.now();
    const base = {
      summary: 'Sentetik test özeti, yeterince uzun bir açıklama metni.',
      content: 'Sentetik içerik. Gizlitestkelimesi geçiyor.',
      contentType: 'concert_news' as const,
      coverImage: 'https://cdn.example.test/kapak.jpg'
    };
    const rows: Array<[string, Record<string, unknown>]> = [
      ['public', { status: 'published', publishedAt: new Date(now - 60_000) }],
      ['review', { status: 'review', publishedAt: new Date(now - 60_000) }],
      ['scheduled-unapproved', { status: 'scheduled', publishedAt: new Date(now - 60_000) }],
      ['deleted', { status: 'published', publishedAt: new Date(now - 60_000), deletedAt: new Date() }],
      ['future', { status: 'published', publishedAt: new Date(now + 86_400_000) }],
      ['no-cover', { status: 'published', publishedAt: new Date(now - 60_000), coverImage: '' }],
      ['rejected', { status: 'rejected', publishedAt: new Date(now - 60_000) }]
    ];
    for (const [key, extra] of rows) {
      const post = await prisma.feedPost.create({
        data: {
          ...base,
          slug: `${P}${key}`,
          title: `FAZ5 test ${key}`,
          ...extra,
          media: { create: [{ type: 'embed', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', sortOrder: 0 }] }
        } as never
      });
      ids[key] = post.id;
    }
    const a = await prisma.user.create({ data: { firebaseUid: `${P}uid-a`, email: `${P}a@example.test`, displayName: 'A' } });
    const b = await prisma.user.create({ data: { firebaseUid: `${P}uid-b`, email: `${P}b@example.test`, displayName: 'B' } });
    userA = a.id;
    userB = b.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.feedPost.deleteMany({ where: { slug: { startsWith: P } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: P } } });
  });

  const hidden = ['review', 'scheduled-unapproved', 'deleted', 'future', 'no-cover', 'rejected'];
  const testIds = () => new Set(Object.values(ids));

  it('liste, raf ve video havuzu, trend yalnız yayındaki haberi içerir', async () => {
    const lists = [
      (await feed.listPublishedFeedPosts({ limit: 60 })).posts,
      await feed.listFeedRailPool(120),
      await feed.listFeedVideoPosts(40),
      await feed.getTrendingFeedPosts(40)
    ];
    for (const list of lists) {
      const mine = list.filter((p) => testIds().has(p.id)).map((p) => p.id);
      for (const h of hidden) expect(mine).not.toContain(ids[h]);
    }
    expect(lists[0]!.some((p) => p.id === ids.public)).toBe(true);
    const video = lists[2]!.find((p) => p.id === ids.public);
    expect(video?.hasVideo).toBe(true);
  });

  it('detay ve arama gizli haberi döndürmez', async () => {
    expect(await feed.getFeedPostBySlug(`${P}public`)).not.toBeNull();
    for (const h of hidden) expect(await feed.getFeedPostBySlug(`${P}${h}`)).toBeNull();
    const found = (await feed.searchFeedPosts('Gizlitestkelimesi', { limit: 50 })).map((p) => p.id);
    for (const h of hidden) expect(found).not.toContain(ids[h]);
  });

  it('etkileşim durumu, beğeni ve kaydetme gizli haberde reddedilir', async () => {
    for (const h of hidden) {
      await expect(feed.getFeedInteractionState(ids[h]!, userA)).rejects.toBeInstanceOf(feed.FeedPostNotPublicError);
      await expect(feed.toggleFeedLike(ids[h]!, userA)).rejects.toBeInstanceOf(feed.FeedPostNotPublicError);
      await expect(feed.toggleFeedBookmark(ids[h]!, userA)).rejects.toBeInstanceOf(feed.FeedPostNotPublicError);
    }
  });

  it('görüntülenme ve CTA sayacı gizli habere yazılmaz', async () => {
    for (const h of ['review', 'future', 'no-cover']) {
      await feed.recordFeedView(ids[h]!);
      await feed.recordFeedCtaClick(ids[h]!);
      const row = await prisma.feedPost.findUniqueOrThrow({ where: { id: ids[h]! }, select: { viewCount: true, ctaClickCount: true } });
      expect(row).toEqual({ viewCount: 0, ctaClickCount: 0 });
    }
    await feed.recordFeedView(ids.public!);
    const pub = await prisma.feedPost.findUniqueOrThrow({ where: { id: ids.public! }, select: { viewCount: true } });
    expect(pub.viewCount).toBe(1);
  });

  it('beğeni durumu hesaplar arasında sızmaz; eş zamanlı çift beğeni sayacı bir kez artırır', async () => {
    const results = await Promise.allSettled([feed.toggleFeedLike(ids.public!, userA), feed.toggleFeedLike(ids.public!, userA)]);
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    const a = await feed.getFeedInteractionState(ids.public!, userA);
    const b = await feed.getFeedInteractionState(ids.public!, userB);
    const anon = await feed.getFeedInteractionState(ids.public!, null);
    expect(a.liked).toBe(true);
    expect(b).toMatchObject({ liked: false, bookmarked: false });
    expect(anon).toMatchObject({ liked: false, bookmarked: false });
    const likes = await prisma.feedLike.count({ where: { postId: ids.public! } });
    expect(likes).toBe(1);
    expect(a.likeCount).toBe(1);
  });
});
