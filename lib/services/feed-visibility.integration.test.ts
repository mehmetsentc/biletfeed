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

  it('ilgili etkinlikler yalnız güvenilir ilişkiden; taslak, iptal edilmiş ve geçmiş etkinlik yok', async () => {
    const events = await import('@/lib/services/events');
    const tag = `${P}ev${Date.now()}`;
    const owner = await prisma.user.create({ data: { firebaseUid: `${tag}-o`, email: `${P}${tag}-o@example.test`, displayName: 'O' } });
    const org = await prisma.organizer.create({ data: { slug: `${tag}-org`, name: 'Sentetik Org', description: 'x', ownerId: owner.id, status: 'approved' } });
    const city = await prisma.city.create({ data: { slug: `${tag}-c`, name: 'C' } });
    const category = await prisma.category.create({ data: { slug: `${tag}-k`, name: 'K' } });
    const artist = await prisma.artist.create({ data: { slug: `${tag}-sanatci`, name: 'Sentetik Sanatçı' } });
    const mk = async (slug: string, offsetDays: number, extra: Record<string, unknown> = {}) => {
      const start = new Date(Date.now() + offsetDays * 864e5);
      return prisma.event.create({
        data: {
          slug: `${tag}-${slug}`, title: slug, description: 'x', organizerId: org.id, cityId: city.id, categoryId: category.id,
          coverImage: 'https://example.test/c.jpg', startDate: start, endDate: new Date(start.getTime() + 3 * 36e5), status: 'published',
          ...extra
        } as never
      });
    };
    try {
      const own = await mk('kendi', 10);
      const byArtist = await mk('sanatci-etkinligi', 20, { artists: { create: [{ artistId: artist.id }] } });
      const draft = await mk('taslak', 15, { status: 'draft', artists: { create: [{ artistId: artist.id }] } });
      const cancelled = await mk('iptal', 15, { status: 'cancelled', artists: { create: [{ artistId: artist.id }] } });
      const past = await mk('gecmis', -5, { artists: { create: [{ artistId: artist.id }] } });
      const unrelated = await mk('ilgisiz', 12);

      const result = (await events.getEventsForFeedPost({ eventId: own.id, artistIds: [artist.id] }, 10)).map((e) => e.id);
      expect(result[0]).toBe(own.id);
      expect(result).toContain(byArtist.id);
      for (const bad of [draft.id, cancelled.id, past.id, unrelated.id]) expect(result).not.toContain(bad);
      expect(await events.getEventsForFeedPost({ eventId: null, artistIds: [] })).toEqual([]);
      expect(await events.getEventsForFeedPost({ eventId: null, artistIds: ["x' OR 1=1"] })).toEqual([]);
    } finally {
      await prisma.event.deleteMany({ where: { slug: { startsWith: tag } } });
      await prisma.artist.deleteMany({ where: { slug: { startsWith: tag } } });
      await prisma.organizer.deleteMany({ where: { slug: { startsWith: tag } } });
      await prisma.city.deleteMany({ where: { slug: { startsWith: tag } } });
      await prisma.category.deleteMany({ where: { slug: { startsWith: tag } } });
      await prisma.user.deleteMany({ where: { id: owner.id } });
    }
  });

  it('kaydedilenler: yalnız sahibinin, yalnız yayındaki haberler; çıkarma idempotent', async () => {
    // Doğrudan kayıt: gizli haberlere toggle ile kayıt eklenemez (kapı), bu yüzden
    // "önce yayındaydı, sonra kaldırıldı" durumunu doğrudan satırla kuruyoruz.
    await prisma.feedBookmark.createMany({
      data: [ids.public!, ids.review!, ids.deleted!, ids.future!].map((postId) => ({ postId, userId: userB })),
      skipDuplicates: true
    });
    const b = await feed.listFeedBookmarksForUser(userB, 1);
    expect(b.posts.map((p) => p.id)).toEqual([ids.public]);
    expect(b.total).toBe(1);
    expect(b.hiddenCount).toBe(3);
    const a = await feed.listFeedBookmarksForUser(userA, 1);
    expect(a.posts.map((p) => p.id)).not.toContain(ids.public);

    const before = await prisma.feedPost.findUniqueOrThrow({ where: { id: ids.public! }, select: { bookmarkCount: true } });
    await Promise.all([feed.removeFeedBookmark(ids.public!, userB), feed.removeFeedBookmark(ids.public!, userB)]);
    await feed.removeFeedBookmark(ids.public!, userB);
    expect(await prisma.feedBookmark.count({ where: { postId: ids.public!, userId: userB } })).toBe(0);
    const after = await prisma.feedPost.findUniqueOrThrow({ where: { id: ids.public! }, select: { bookmarkCount: true } });
    expect(after.bookmarkCount).toBe(Math.max(0, before.bookmarkCount - 1));
    // Başkasının kaydını kaldıramaz: A'nın çağrısı B'nin gizli kayıtlarına dokunmaz
    await feed.removeFeedBookmark(ids.review!, userA);
    expect(await prisma.feedBookmark.count({ where: { postId: ids.review!, userId: userB } })).toBe(1);
  });

  it('kaydedilenler sayfalaması sunucu tarafında, tekrar ve atlama yok', async () => {
    const extra = [] as string[];
    for (let i = 0; i < 14; i++) {
      const p = await prisma.feedPost.create({
        data: {
          slug: `${P}bm-${i}`, title: `bm ${i}`, summary: 'Sentetik özet metni yeterince uzun.', content: 'x',
          contentType: 'music_news', status: 'published', coverImage: 'https://cdn.example.test/k.jpg',
          publishedAt: new Date(Date.now() - 120_000)
        }
      });
      extra.push(p.id);
      await prisma.feedBookmark.create({ data: { postId: p.id, userId: userA, createdAt: new Date(Date.now() - i * 1000) } });
    }
    const p1 = await feed.listFeedBookmarksForUser(userA, 1);
    const p2 = await feed.listFeedBookmarksForUser(userA, 2);
    const seen = [...p1.posts, ...p2.posts].map((p) => p.id).filter((id) => extra.includes(id));
    expect(p1.posts).toHaveLength(12);
    expect(new Set(seen).size).toBe(14);
  });

  it('raf ayarları: sıra ve gizleme kalıcı, kategori senkronu geri yazmaz, eksik liste reddedilir', async () => {
    await feed.ensureFeedCategories();
    const before = await feed.listFeedShelfSettings();
    try {
      const reversed = [...before].reverse().map((s, i) => ({ id: s.id, isActive: i !== 0 }));
      const saved = await feed.saveFeedShelfSettings(reversed);
      expect(saved.map((s) => s.id)).toEqual(reversed.map((r) => r.id));
      await feed.ensureFeedCategories();
      const afterSync = await feed.listFeedShelfSettings();
      expect(afterSync.map((s) => s.id)).toEqual(reversed.map((r) => r.id));
      expect(afterSync[0]!.isActive).toBe(false);
      const publicCats = await feed.listFeedCategoriesWithPosts();
      expect(publicCats.map((c) => c.slug)).not.toContain(afterSync[0]!.slug);
      await expect(feed.saveFeedShelfSettings(reversed.slice(1))).rejects.toThrow();
      await expect(feed.saveFeedShelfSettings([...reversed, reversed[0]!])).rejects.toThrow();
    } finally {
      await feed.saveFeedShelfSettings(before.map((s) => ({ id: s.id, isActive: s.isActive })));
    }
  });
});

