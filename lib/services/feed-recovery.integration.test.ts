/**
 * GÖREV 07.2 — Editoryal kurtarma (720 haber) entegrasyon testleri (gerçek PostgreSQL).
 * Varsayılan `npm test` çalıştırmasında ATLANIR; yalnızca yerel/izole veritabanında:
 *   DB_INTEGRATION_URL=postgresql://postgres:postgres@localhost:5432/<db> DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const baseUrl = process.env.DB_INTEGRATION_URL;
const suite = baseUrl ? describe : describe.skip;

suite('07.2 editoryal kurtarma (gerçek PostgreSQL)', () => {
  let prisma: typeof import('@/lib/db/prisma').prisma;
  let svc: typeof import('@/lib/services/feed-recovery');
  let feed: typeof import('@/lib/services/feed');
  let manifest: import('@/lib/feed/recovery/plan').RecoveryManifest;
  const COVER = 'https://firebasestorage.googleapis.com/v0/b/test/o/it072.webp';
  const UID = '00000000-0000-4000-8000-000000000072';
  let control: { id: string; slug: string };

  async function seed(i: number, over: Record<string, unknown> = {}) {
    const it = manifest.items[i];
    return prisma.feedPost.create({
      data: {
        id: it.id,
        slug: `it072-${i}`,
        title: it.title,
        summary: 'Özet metni',
        content: `İçerik ${i}`,
        contentType: 'music_news',
        coverImage: COVER,
        status: 'published',
        publishedAt: new Date(it.publishedAt),
        viewCount: 10 + i,
        aiProvider: 'openai',
        aiMetadata: { autoPublishedAt: it.publishedAt },
        ...over
      }
    });
  }

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(baseUrl!) || process.env.DATABASE_URL !== baseUrl) {
      throw new Error('Entegrasyon testi yalnızca DATABASE_URL=DB_INTEGRATION_URL olan yerel veritabanında çalışır');
    }
    delete process.env.VERCEL_ENV;
    delete process.env.FEED_DAILY_AUTOPUBLISH;
    ({ prisma } = await import('@/lib/db/prisma'));
    svc = await import('@/lib/services/feed-recovery');
    feed = await import('@/lib/services/feed');
    manifest = svc.getRecoveryManifest('feed-icerik-incelemesi-2026-12-08');
    await prisma.feedPost.deleteMany({ where: { OR: [{ slug: { startsWith: 'it072-' } }, { id: { in: manifest.items.map((x) => x.id) } }] } });
    for (const i of [0, 1, 2]) await seed(i);
    await seed(3, { title: 'Editör rapordan sonra başlığı düzeltti' });
    await seed(4, { aiMetadata: { approvedBy: UID, approvedAt: '2026-12-09T09:00:00.000Z' } });
    // Kontrol: manifestte OLMAYAN, aynı pencerede yayınlanmış haber — asla etkilenmemeli
    control = await prisma.feedPost.create({
      data: {
        slug: 'it072-control',
        title: 'Manifest dışı haber',
        summary: 'Özet',
        content: 'İçerik',
        contentType: 'music_news',
        coverImage: COVER,
        status: 'published',
        publishedAt: new Date('2026-12-06T17:55:00.000Z')
      },
      select: { id: true, slug: true }
    });
  });

  afterAll(async () => {
    await prisma.feedPost.deleteMany({ where: { slug: { startsWith: 'it072-' } } });
  });

  it('dry-run hiçbir şey yazmaz ve kesin kümeyi sınıflandırır', async () => {
    const before = await prisma.feedPost.findMany({ where: { slug: { startsWith: 'it072-' } }, orderBy: { slug: 'asc' } });
    const plan = await svc.planEditorialRecovery(manifest.reportId);
    const after = await prisma.feedPost.findMany({ where: { slug: { startsWith: 'it072-' } }, orderBy: { slug: 'asc' } });
    expect(after).toEqual(before);
    expect(plan.total).toBe(720);
    expect(plan.counts.unpublish).toBe(3);
    expect(plan.counts.separate_review).toBe(2);
    expect(plan.counts.not_found).toBe(715);
    expect(plan.entries.some((e) => e.id === control.id)).toBe(false);
    expect(plan.planHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gruplar ayrı planlanır: bir grubun planHash\'i diğer grubu veya tümünü uygulayamaz', async () => {
    const full = await svc.planEditorialRecovery(manifest.reportId);
    const g = manifest.items[0].group;
    const other = manifest.items.find((i) => i.group !== g)!.group;
    const onlyG = await svc.planEditorialRecovery(manifest.reportId, g);
    expect(onlyG.total).toBe(manifest.items.filter((i) => i.group === g).length);
    expect(onlyG.entries.every((e) => e.group === g)).toBe(true);
    expect(onlyG.planHash).not.toBe(full.planHash);
    await expect(
      svc.applyEditorialRecovery({ reportId: manifest.reportId, group: other, planHash: onlyG.planHash, actorUid: UID })
    ).rejects.toThrow(/Plan değişti/);
    await expect(
      svc.applyEditorialRecovery({ reportId: manifest.reportId, planHash: onlyG.planHash, actorUid: UID })
    ).rejects.toThrow(/Plan değişti/);
    await expect(svc.planEditorialRecovery(manifest.reportId, 'yok')).rejects.toThrow(/Bilinmeyen grup/);
    const still = await prisma.feedPost.count({ where: { slug: { startsWith: 'it072-' }, status: 'published' } });
    expect(still).toBe(6);
  });

  it('dry-run sonrası editör değişikliği → eski planHash reddedilir, editör değişikliği korunur', async () => {
    const stale = await svc.planEditorialRecovery(manifest.reportId);
    await prisma.feedPost.update({ where: { id: manifest.items[2].id }, data: { content: 'Editörün eşzamanlı düzeltmesi' } });
    await expect(svc.applyEditorialRecovery({ reportId: manifest.reportId, planHash: stale.planHash, actorUid: UID })).rejects.toThrow(/Plan değişti/);
    const p2 = await prisma.feedPost.findUniqueOrThrow({ where: { id: manifest.items[2].id } });
    expect(p2.status).toBe('published');
    expect(p2.content).toBe('Editörün eşzamanlı düzeltmesi');
  });

  it('Preview salt okunur ortamda uygulama engellenir', async () => {
    const plan = await svc.planEditorialRecovery(manifest.reportId);
    process.env.VERCEL_ENV = 'preview';
    try {
      await expect(svc.applyEditorialRecovery({ reportId: manifest.reportId, planHash: plan.planHash, actorUid: UID })).rejects.toThrow(/salt okunur/);
    } finally {
      delete process.env.VERCEL_ENV;
    }
  });

  it('uygulama: yalnızca kesin küme incelemeye alınır; hiçbir veri silinmez; batch + idempotent', async () => {
    const plan = await svc.planEditorialRecovery(manifest.reportId);
    const res = await svc.applyEditorialRecovery({ reportId: manifest.reportId, planHash: plan.planHash, actorUid: UID, batchSize: 2 });
    expect(res.applied).toBe(3);
    expect(res.done).toBe(true);
    for (const i of [0, 1, 2]) {
      const p = await prisma.feedPost.findUniqueOrThrow({ where: { id: manifest.items[i].id } });
      expect(p.status).toBe('review');
      expect(p.deletedAt).toBeNull();
      expect(p.slug).toBe(`it072-${i}`);
      expect(p.viewCount).toBe(10 + i);
      expect(p.publishedAt?.toISOString()).toBe(manifest.items[i].publishedAt);
      const meta = p.aiMetadata as Record<string, any>;
      expect(meta.recovery.prevStatus).toBe('published');
      expect(meta.recovery.prevPublishedAt).toBe(manifest.items[i].publishedAt);
      expect(meta.editorialReview.class).toBe(manifest.items[i].class);
      expect(meta.editorialHistory.at(-1).action).toBe('recovery.unpublish');
      expect(meta.autoPublishedAt).toBe(manifest.items[i].publishedAt);
    }
    // ayrı incelemeye kalanlar ve manifest dışı haber dokunulmadı
    for (const id of [manifest.items[3].id, manifest.items[4].id, control.id]) {
      expect((await prisma.feedPost.findUniqueOrThrow({ where: { id } })).status).toBe('published');
    }
    // tekrar: hiçbir şey yapılmaz
    const again = await svc.planEditorialRecovery(manifest.reportId);
    expect(again.counts.unpublish).toBe(0);
    expect(again.counts.already_done).toBe(3);
    const res2 = await svc.applyEditorialRecovery({ reportId: manifest.reportId, planHash: again.planHash, actorUid: UID });
    expect(res2.applied).toBe(0);
  });

  it('yayından kalkan haber herkese açık hiçbir yüzeyde görünmez', async () => {
    const id = manifest.items[0].id;
    expect(await feed.getFeedPostBySlug('it072-0')).toBeNull();
    const list = JSON.stringify(await feed.listPublishedFeedPosts({ limit: 50 }));
    expect(list).not.toContain(id);
    expect(list).toContain(control.id);
    expect(await prisma.feedPost.count({ where: { id, ...feed.publishedWithImageWhere() } })).toBe(0);
    expect(JSON.stringify(await feed.searchFeedPosts(manifest.items[0].title.slice(0, 12), { limit: 50 }))).not.toContain(id);
  });

  it('incelemedeki habere yeni beğeni/kaydetme eklenmez; mevcut etkileşim geri alınabilir ve korunur (07.3)', async () => {
    const id = manifest.items[0].id;
    expect((await prisma.feedPost.findUniqueOrThrow({ where: { id } })).status).toBe('review');
    const user = await prisma.user.create({ data: { firebaseUid: `it073-like-${Date.now()}`, email: `it073-${Date.now()}@example.test`, displayName: 'IT 07.3' } });
    // İncelemeye alınmadan önce verilmiş beğeni (doğrudan kayıt — geçmiş etkileşimi temsil eder)
    await prisma.feedBookmark.create({ data: { postId: id, userId: user.id } });
    await expect(feed.toggleFeedLike(id, user.id)).rejects.toBeInstanceOf(feed.FeedPostNotPublicError);
    expect(await prisma.feedLike.count({ where: { postId: id } })).toBe(0);
    // Geri alma serbest: kullanıcı kendi etkileşimini kaldırabilir
    await expect(feed.toggleFeedBookmark(id, user.id)).resolves.toEqual({ bookmarked: false });
    await expect(feed.toggleFeedBookmark(id, user.id)).rejects.toBeInstanceOf(feed.FeedPostNotPublicError);
    // Herkese açık habere beğeni normal çalışır
    await expect(feed.toggleFeedLike(control.id, user.id)).resolves.toEqual({ liked: true });
    await expect(feed.toggleFeedLike(control.id, user.id)).resolves.toEqual({ liked: false });
  });

  it('incelemedeki haber hiçbir eski yoldan yayına alınamaz (admin PATCH, publish, zamanla, otomasyon)', async () => {
    const id = manifest.items[1].id;
    await expect(feed.updateAdminFeedPost(id, { status: 'published' }, UID)).rejects.toThrow(/kontrol listesi/);
    await expect(feed.publishFeedPost(id, { kind: 'admin', uid: UID })).rejects.toThrow(/kontrol listesi/);
    await expect(feed.publishFeedPost(id, { kind: 'automation' })).rejects.toThrow();
    const { scheduleFeedPost } = await import('@/lib/services/feed-editorial-actions');
    await expect(scheduleFeedPost(id, new Date(Date.now() + 3 * 3600_000), UID)).rejects.toThrow(/kontrol listesi/);
    expect((await prisma.feedPost.findUniqueOrThrow({ where: { id } })).status).toBe('review');
  });

  it('yeniden yayın: kontrol listesi + not zorunlu; eski slug ve orijinal yayın tarihiyle döner', async () => {
    const id = manifest.items[0].id;
    await expect(svc.decideRecoveredPost(id, { decision: 'republish', checks: { source: true }, note: 'Kaynak açıldı ve doğrulandı' }, UID)).rejects.toThrow(/Kontrol listesi eksik/);
    const all = { source: true, facts: true, imageRights: true, originality: true, freshness: true };
    await expect(svc.decideRecoveredPost(id, { decision: 'republish', checks: all, note: 'kısa' }, UID)).rejects.toThrow(/doğrulama notu/);
    const out = await svc.decideRecoveredPost(id, { decision: 'republish', checks: all, note: 'Billboard orijinal haberiyle doğrulandı' }, UID);
    expect(out.status).toBe('published');
    const p = await prisma.feedPost.findUniqueOrThrow({ where: { id } });
    expect(p.slug).toBe('it072-0');
    expect(p.publishedAt?.toISOString()).toBe(manifest.items[0].publishedAt);
    const meta = p.aiMetadata as Record<string, any>;
    expect(meta.editorialReview.verification.by).toBe(UID);
    expect(meta.approvedBy).toBe(UID);
    expect(await feed.getFeedPostBySlug('it072-0')).not.toBeNull();
    // Doğrulanmış haber sonraki dry-run'da editor_decided: toplu işlem tekrar dokunmaz
    const plan = await svc.planEditorialRecovery(manifest.reportId);
    expect(plan.entries.find((e) => e.id === id)?.decision).toBe('editor_decided');
  });

  it('eşzamanlı iki karar: yalnızca biri yazılır', async () => {
    const id = manifest.items[1].id;
    const results = await Promise.allSettled([
      svc.decideRecoveredPost(id, { decision: 'archive', note: 'Kaynak erişilemiyor, arşiv' }, UID),
      svc.decideRecoveredPost(id, { decision: 'note', note: 'Editör B notu' }, UID)
    ]);
    expect(results.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
    const p = await prisma.feedPost.findUniqueOrThrow({ where: { id } });
    expect(p.deletedAt).toBeNull();
    const meta = p.aiMetadata as Record<string, any>;
    // Kaybolan güncelleme yok: geçmişte yazılan her karar mevcut, çakışan reddedilmiş
    const actions = (meta.editorialHistory as Array<{ action: string }>).map((h) => h.action);
    const fulfilled = results.filter((r) => r.status === 'fulfilled').length;
    expect(actions.filter((a) => a !== 'recovery.unpublish').length).toBe(fulfilled);
  });

  it('arşiv: silinmez, herkese açık değil, gerekçe zorunlu', async () => {
    const id = manifest.items[2].id;
    await expect(svc.decideRecoveredPost(id, { decision: 'archive', note: '' }, UID)).rejects.toThrow(/gerekçe/);
    await svc.decideRecoveredPost(id, { decision: 'archive', note: 'Güncelliğini yitirmiş haber' }, UID);
    const p = await prisma.feedPost.findUniqueOrThrow({ where: { id } });
    expect(p.status).toBe('archived');
    expect(p.deletedAt).toBeNull();
    expect(p.content).toBe('Editörün eşzamanlı düzeltmesi');
    expect(await feed.getFeedPostBySlug('it072-2')).toBeNull();
  });

  it('admin filtreleri gerçek veriden çalışır', async () => {
    const inReview = await feed.listAdminFeedPosts(undefined, false, { review: 'any' });
    expect(inReview.every((p) => p.editorial.review?.reportId === manifest.reportId)).toBe(true);
    const verified = await feed.listAdminFeedPosts(undefined, false, { review: 'verified' });
    expect(verified.map((p) => p.id)).toContain(manifest.items[0].id);
    const manual = await feed.listAdminFeedPosts(undefined, false, { origin: 'manual' });
    expect(manual.map((p) => p.id)).toContain(control.id);
    const stats = await svc.getRecoveryStats(manifest.reportId);
    expect(stats.republished).toBeGreaterThanOrEqual(1);
    expect(stats.archived).toBeGreaterThanOrEqual(1);
  });
});

suite('08.2 Grup C (548) — ayrı rapor, ayrı onay (gerçek PostgreSQL)', () => {
  let prisma: typeof import('@/lib/db/prisma').prisma;
  let svc: typeof import('@/lib/services/feed-recovery');
  let c: import('@/lib/feed/recovery/plan').RecoveryManifest;
  let ab: import('@/lib/feed/recovery/plan').RecoveryManifest;
  const UID = '00000000-0000-4000-8000-000000000082';
  const GROUP_C = 'C_2026_12_06_admin_bulk_previous';

  async function seedC(i: number, over: Record<string, unknown> = {}) {
    const it = c.items[i];
    return prisma.feedPost.create({
      data: {
        id: it.id,
        slug: `it082c-${i}`,
        title: `C başlık ${i}`,
        summary: 'Özet',
        content: `İçerik ${i}`,
        contentType: 'concert_news',
        coverImage: 'https://firebasestorage.googleapis.com/v0/b/test/o/it082.webp',
        status: 'published',
        publishedAt: new Date(it.publishedAt),
        aiMetadata: { autoPublishedAt: it.publishedAt },
        ...over
      }
    });
  }

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(baseUrl!) || process.env.DATABASE_URL !== baseUrl) {
      throw new Error('Entegrasyon testi yalnızca DATABASE_URL=DB_INTEGRATION_URL olan yerel veritabanında çalışır');
    }
    delete process.env.VERCEL_ENV;
    ({ prisma } = await import('@/lib/db/prisma'));
    svc = await import('@/lib/services/feed-recovery');
    c = svc.getRecoveryManifest('feed-c-admin-bulk-previous-2026-12-06');
    ab = svc.getRecoveryManifest('feed-icerik-incelemesi-2026-12-08');
    await prisma.feedPost.deleteMany({ where: { OR: [{ slug: { startsWith: 'it082c-' } }, { id: { in: c.items.slice(0, 5).map((x) => x.id) } }] } });
    await seedC(0);
    await seedC(1);
    // toplu işlemden sonra editör düzenlemesi → otomatik değiştirilmez
    await seedC(2, { aiMetadata: { lastEditedAt: '2026-12-07T09:00:00.000Z' } });
  });

  afterAll(async () => {
    await prisma.feedPost.deleteMany({ where: { slug: { startsWith: 'it082c-' } } });
  });

  it('manifestler çakışmıyor; C dry-run yazmaz ve yalnızca C kümesini sınıflandırır', async () => {
    expect(svc.findManifestOverlaps([ab, c])).toEqual([]);
    const plan = await svc.planEditorialRecovery(c.reportId, GROUP_C);
    expect(plan.total).toBe(548);
    expect(plan.counts.unpublish).toBe(2);
    expect(plan.counts.separate_review).toBe(1);
    expect(plan.counts.not_found).toBe(545);
    expect((await prisma.feedPost.findUniqueOrThrow({ where: { id: c.items[0].id } })).status).toBe('published');
  });

  it('A/B planHash ile C uygulanamaz; C planHash ile A/B uygulanamaz', async () => {
    const planAB = await svc.planEditorialRecovery(ab.reportId);
    await expect(svc.applyEditorialRecovery({ reportId: c.reportId, group: GROUP_C, planHash: planAB.planHash, actorUid: UID })).rejects.toThrow();
    const planC = await svc.planEditorialRecovery(c.reportId, GROUP_C);
    await expect(svc.applyEditorialRecovery({ reportId: ab.reportId, planHash: planC.planHash, actorUid: UID })).rejects.toThrow();
  });

  it('uygulama: yalnızca C kesin kümesi, silme yok, denetim izi + idempotent', async () => {
    const plan = await svc.planEditorialRecovery(c.reportId, GROUP_C);
    const res = await svc.applyEditorialRecovery({ reportId: c.reportId, group: GROUP_C, planHash: plan.planHash, actorUid: UID, batchSize: 1 });
    expect(res.applied).toBe(2);
    for (const i of [0, 1]) {
      const p = await prisma.feedPost.findUniqueOrThrow({ where: { id: c.items[i].id } });
      expect(p.status).toBe('review');
      expect(p.deletedAt).toBeNull();
      const meta = p.aiMetadata as Record<string, any>;
      expect(meta.editorialReview).toMatchObject({ reportId: c.reportId, group: GROUP_C, class: 'UNREVIEWED_BULK' });
      expect(meta.editorialHistory.at(-1)).toMatchObject({ action: 'recovery.unpublish', by: UID, reportId: c.reportId });
    }
    expect((await prisma.feedPost.findUniqueOrThrow({ where: { id: c.items[2].id } })).status).toBe('published');
    const again = await svc.planEditorialRecovery(c.reportId, GROUP_C);
    expect(again.counts.unpublish).toBe(0);
    expect(again.counts.already_done).toBe(2);
  });

  it('C kapsamındaki haber kontrol listesiyle yeniden yayınlanabilir (yeniden yayın yolu)', async () => {
    const id = c.items[0].id;
    const checks = { source: true, facts: true, imageRights: true, originality: true, freshness: true };
    await svc.decideRecoveredPost(id, { decision: 'republish', checks, note: 'Kaynak kontrol edildi' }, UID);
    const p = await prisma.feedPost.findUniqueOrThrow({ where: { id } });
    expect(p.status).toBe('published');
    expect(p.publishedAt?.toISOString()).toBe(c.items[0].publishedAt);
  });
});
