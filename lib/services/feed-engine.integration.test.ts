/**
 * GÖREV 07 — Feed haber motoru entegrasyon testleri (gerçek PostgreSQL).
 *
 * Varsayılan `npm test` çalıştırmasında ATLANIR. Yalnızca yerel/izole veritabanı:
 *   DB_INTEGRATION_URL=postgresql://postgres:postgres@localhost:5432/biletfeed_feed07_it \
 *   DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 * Şema önceden `prisma db push` ile uygulanmış olmalı.
 *
 * AI sağlayıcısı ve kapak yükleme TAKLİT edilir (ağ çağrısı yok).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/feed/ai-editor', async (orig) => {
  const actual = await orig<typeof import('@/lib/feed/ai-editor')>();
  return {
    ...actual,
    analyzeDiscoveryItem: vi.fn(async () => ({
      isRelevant: true,
      contentType: 'concert_news',
      reason: 'test',
      model: 'gpt-4o-mini',
      usage: { inputTokens: 100, outputTokens: 20 }
    })),
    rewriteDiscoveryItem: vi.fn(async () => ({
      title: 'Örnek Grup İstanbul konseri açıklandı',
      slug: 'ornek-grup-istanbul-konseri',
      headline: 'Örnek Grup İstanbul konseri açıklandı',
      summary: 'Örnek Grup İstanbul’da konser verecek.',
      // Kaynakta OLMAYAN rakam: olgu kontrolü yakalamalı
      content: 'Örnek Grup İstanbul’da konser verecek. Konsere 45000 kişi bekleniyor.',
      excerpt: 'Örnek Grup İstanbul’da konser verecek.',
      contentType: 'concert_news',
      tags: ['konser'],
      seoTitle: 'Örnek Grup İstanbul konseri',
      seoDescription: 'Örnek Grup İstanbul konseri açıklandı.',
      seoKeywords: ['konser'],
      readingTimeMinutes: 1,
      isFeatured: true,
      meta: {
        editorId: 'concert',
        editorLabel: 'Konser editörü',
        provider: 'openai',
        model: 'gpt-4o-mini',
        usage: { inputTokens: 900, outputTokens: 400 }
      }
    }))
  };
});
vi.mock('@/lib/feed/branded-cover', async (orig) => {
  const actual = await orig<typeof import('@/lib/feed/branded-cover')>();
  return { ...actual, generateAndUploadBrandedFeedCover: vi.fn(async () => null) };
});

const baseUrl = process.env.DB_INTEGRATION_URL;
const suite = baseUrl ? describe : describe.skip;

suite('feed haber motoru (gerçek PostgreSQL)', () => {
  let prisma: typeof import('@/lib/db/prisma').prisma;

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(baseUrl!) || process.env.DATABASE_URL !== baseUrl) {
      throw new Error('Entegrasyon testi yalnızca DATABASE_URL=DB_INTEGRATION_URL olan yerel veritabanında çalışır');
    }
    delete process.env.VERCEL_ENV;
    delete process.env.FEED_DAILY_AUTOPUBLISH;
    ({ prisma } = await import('@/lib/db/prisma'));
    await prisma.platformSetting.deleteMany({ where: { OR: [{ key: { startsWith: 'ai_usage:feed:' } }, { key: { startsWith: 'feed_lock:' } }] } });
    await prisma.feedPost.deleteMany({ where: { slug: { startsWith: 'it07-' } } });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('AI defteri eşzamanlı artışlarda kayıp yazmaz (atomik upsert)', async () => {
    const { recordAiCall, getBudgetStatus } = await import('@/lib/ai/usage');
    await Promise.all(
      Array.from({ length: 25 }, () =>
        recordAiCall({ scope: 'feed', model: 'gpt-4o-mini', usage: { inputTokens: 1000, outputTokens: 500 }, promptChars: 4000 })
      )
    );
    const status = await getBudgetStatus('feed');
    expect(status.day.calls).toBe(25);
    expect(status.day.inputTokens).toBe(25_000);
    expect(status.day.outputTokens).toBe(12_500);
    expect(status.month.calls).toBe(25);
    expect(status.day.costMicroUsd).toBeGreaterThan(0);
  });

  it('bütçe aşılınca assertAiBudget kapalı kalır (fail-closed)', async () => {
    const { assertAiBudget, AiBudgetExceededError } = await import('@/lib/ai/usage');
    process.env.FEED_AI_DAILY_BUDGET_USD = '0.000001';
    try {
      await expect(assertAiBudget('feed')).rejects.toBeInstanceOf(AiBudgetExceededError);
    } finally {
      delete process.env.FEED_AI_DAILY_BUDGET_USD;
    }
    await expect(assertAiBudget('feed')).resolves.toBeUndefined();
  });

  it('kira kilidi: aynı anda tek sahip, bırakınca veya süresi dolunca devralınır', async () => {
    const { acquireFeedLease, releaseFeedLease } = await import('@/lib/services/feed-job-lock');
    const results = await Promise.all(Array.from({ length: 8 }, () => acquireFeedLease('it07', 60_000)));
    const owners = results.filter(Boolean);
    expect(owners).toHaveLength(1);
    await releaseFeedLease(owners[0]!);
    const again = await acquireFeedLease('it07', 1);
    expect(again).not.toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    const takeover = await acquireFeedLease('it07', 60_000);
    expect(takeover).not.toBeNull();
    // Eski sahip başkasının kilidini bırakamaz
    await releaseFeedLease(again!);
    expect(await acquireFeedLease('it07', 60_000)).toBeNull();
    await releaseFeedLease(takeover!);
  });

  it('hat: olgu-temelli taslak review’da kalır, uydurma rakam işaretlenir, otomasyon yayınlayamaz, admin onayı kaydedilir', async () => {
    const { processEditorialQueueItem } = await import('@/lib/services/feed-editorial');
    const { publishFeedPost } = await import('@/lib/services/feed');
    const q = await prisma.feedEditorialQueue.create({
      data: {
        sourceUrl: 'https://example.org/haber/ornek-grup-istanbul',
        sourceTitle: 'Örnek Grup İstanbul konseri açıklandı',
        sourceSnippet: 'Örnek Grup İstanbul’da konser verecek. Biletler yakında satışta.',
        sourceName: 'IT Basın',
        contentHash: `it07-${Date.now()}`,
        status: 'pending',
        stage: 'discovery',
        aiAnalysis: {
          sourceId: 'it-press',
          license: 'facts_only',
          scope: { verdict: 'in_scope', score: 4, categories: ['konser'], reason: 'test' }
        }
      }
    });
    const cat = await prisma.feedCategory.upsert({
      where: { slug: 'konser-haberleri' },
      create: { slug: 'konser-haberleri', name: 'Konser Haberleri' },
      update: { isActive: true, deletedAt: null }
    });
    const result = await processEditorialQueueItem(q.id);
    expect(result.postId).toBeTruthy();
    const post = await prisma.feedPost.findUniqueOrThrow({ where: { id: result.postId! } });
    expect(post.status).toBe('review');
    expect(post.feedCategoryId).toBe(cat.id);
    expect(post.isFeatured).toBe(false);
    const meta = post.aiMetadata as Record<string, unknown>;
    expect(meta.sourceLicense).toBe('facts_only');
    expect((meta.factCheck as { ok: boolean }).ok).toBe(false);
    expect(meta.cost).toBeTruthy();

    await prisma.feedPost.update({
      where: { id: post.id },
      data: { slug: `it07-${post.slug}`, coverImage: 'https://biletfeed.com/brand/test-cover.png' }
    });
    await expect(publishFeedPost(post.id, { kind: 'automation' })).rejects.toThrow(/Otomatik yayın engellendi/);
    await publishFeedPost(post.id, { kind: 'admin', uid: 'it-admin' });
    const published = await prisma.feedPost.findUniqueOrThrow({ where: { id: post.id } });
    expect(published.status).toBe('published');
    expect((published.aiMetadata as Record<string, unknown>).approvedBy).toBe('it-admin');

    const qAfter = await prisma.feedEditorialQueue.findUniqueOrThrow({ where: { id: q.id } });
    expect(qAfter.postId).toBe(post.id);
  });

  it('izinsiz (not_permitted) kaynak taslağa dönüşmez; sinyal kaynağı otomatik taslak üretmez', async () => {
    const { processEditorialQueueItem } = await import('@/lib/services/feed-editorial');
    const mk = (license: string, n: number) =>
      prisma.feedEditorialQueue.create({
        data: {
          sourceUrl: `https://example.org/haber/${license}-${n}`,
          sourceTitle: 'Bir festival duyuruldu',
          sourceName: 'IT',
          contentHash: `it07-${license}-${Date.now()}-${n}`,
          status: 'pending',
          stage: 'discovery',
          aiAnalysis: { sourceId: 'it', license }
        }
      });
    const blocked = await mk('not_permitted', 1);
    const signal = await mk('unverified', 2);
    expect((await processEditorialQueueItem(blocked.id)).skipped).toMatch(/izni yok/);
    expect((await processEditorialQueueItem(signal.id)).skipped).toMatch(/Sinyal/);
  });

  it('zamanlanmış haber vakti gelmeden görünmez, gelince görünür', async () => {
    const { publishedWithImageWhere } = await import('@/lib/services/feed');
    const future = new Date(Date.now() + 3_600_000);
    const p = await prisma.feedPost.create({
      data: {
        slug: `it07-scheduled-${Date.now()}`,
        title: 'Zamanlanmış haber',
        summary: 'Özet',
        content: 'İçerik',
        contentType: 'concert_news',
        coverImage: 'https://biletfeed.com/brand/test-cover.png',
        status: 'scheduled',
        publishedAt: future
      }
    });
    const visibleNow = await prisma.feedPost.count({ where: { id: p.id, ...publishedWithImageWhere() } });
    const visibleLater = await prisma.feedPost.count({
      where: { id: p.id, ...publishedWithImageWhere(new Date(future.getTime() + 1000)) }
    });
    expect(visibleNow).toBe(0);
    expect(visibleLater).toBe(1);
  });
});
