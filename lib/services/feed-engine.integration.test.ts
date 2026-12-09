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
        sourceSnippet:
          'Örnek Grup İstanbul’da konser verecek. Grup yeni albümünün ardından hayranlarıyla buluşacağını duyurdu ve konserin ayrıntılarının önümüzdeki günlerde paylaşılacağını belirtti. Açıklamada konserin grubun yılın ilk büyük sahne performansı olacağı da vurgulandı. Biletler yakında satışta.',
        sourceName: 'IT Basın',
        contentHash: `it07-${Date.now()}`,
        status: 'pending',
        stage: 'discovery',
        aiAnalysis: {
          sourceId: 'it-press',
          license: 'facts_only',
          rights: { autoFetch: true, metadata: true, aiProcessing: true, originalArticle: true },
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
          aiAnalysis: { sourceId: 'it', license, rights: { aiProcessing: true, originalArticle: true } }
        }
      });
    const blocked = await mk('not_permitted', 1);
    const signal = await mk('unverified', 2);
    expect((await processEditorialQueueItem(blocked.id)).skipped).toMatch(/hakları/);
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
    const later = new Date(future.getTime() + 1000);
    const count = (at?: Date) => prisma.feedPost.count({ where: { id: p.id, ...publishedWithImageWhere(at) } });
    // GÖREV 07.1: onay kaydı (approvedBy + approvalFingerprint) olmayan zamanlanmış haber hiç görünmez
    expect(await count(later)).toBe(0);
    await prisma.feedPost.update({
      where: { id: p.id },
      data: { aiMetadata: { approvedBy: 'it-admin', approvalFingerprint: 'abc' } }
    });
    expect(await count()).toBe(0);
    expect(await count(later)).toBe(1);
    // Yalnızca approvedBy yetmez
    await prisma.feedPost.update({ where: { id: p.id }, data: { aiMetadata: { approvedBy: 'it-admin' } } });
    expect(await count(later)).toBe(0);
  });

  it('GÖREV 07.1: zamanlanmış onay önemli değişiklikte düşer; istemci onay alanı yazamaz', async () => {
    const { scheduleFeedPost } = await import('@/lib/services/feed-editorial-actions');
    const { updateAdminFeedPost, enforceScheduledApproval } = await import('@/lib/services/feed');
    const p = await prisma.feedPost.create({
      data: {
        slug: `it07-approval-${Date.now()}`,
        title: 'Onay testi',
        summary: 'Özet',
        content: 'İçerik metni',
        contentType: 'concert_news',
        coverImage: 'https://biletfeed.com/brand/test-cover.png',
        status: 'review',
        aiProvider: 'openai'
      }
    });
    const when = new Date(Date.now() + 3_600_000);
    await scheduleFeedPost(p.id, when, 'it-admin');
    let row = await prisma.feedPost.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.status).toBe('scheduled');
    const meta = row.aiMetadata as Record<string, unknown>;
    expect(meta.approvedBy).toBe('it-admin');
    expect(typeof meta.approvalFingerprint).toBe('string');

    // Değişiklik yoksa onay geçerli kalır
    expect(await enforceScheduledApproval(p.id, 'test')).toBe(false);

    // İstemci onay alanını taklit edemez; başlık değişince onay düşer
    await updateAdminFeedPost(p.id, {
      title: 'Onay testi — değişti',
      aiMetadata: { approvedBy: 'sahte', approvalFingerprint: 'sahte', note: 'ok' }
    } as never);
    row = await prisma.feedPost.findUniqueOrThrow({ where: { id: p.id } });
    const after = row.aiMetadata as Record<string, unknown>;
    expect(row.status).toBe('review');
    expect(row.publishedAt).toBeNull();
    expect(after.approvedBy).toBeUndefined();
    expect(after.approvalFingerprint).toBeUndefined();
    expect(after.approvalRevokedReason).toBeTruthy();
    expect(after.note).toBe('ok');
  });

  it('GÖREV 07.1: AI bütçe rezervasyonu eşzamanlı çağrılarda limiti aşmaz', async () => {
    const { reserveAiBudget, ledgerKeys, parseLedger, AiBudgetExceededError } = await import('@/lib/ai/usage');
    await prisma.platformSetting.deleteMany({ where: { key: { startsWith: 'ai_usage:feed:' } } });
    // gpt-4o-mini: 3000 karakter ≈ 1000 girdi token + 1000 çıktı → ~0.00075 USD; limit 0.01 USD → en fazla 13 çağrı
    const env = { FEED_AI_DAILY_BUDGET_USD: '0.01', FEED_AI_MONTHLY_BUDGET_USD: '15' };
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, () => reserveAiBudget('feed', { model: 'gpt-4o-mini', promptChars: 3000, maxTokens: 1000 }, env))
    );
    const ok = results.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<number>[];
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok.length).toBeGreaterThan(0);
    expect(rejected.length).toBeGreaterThan(0);
    expect(rejected.every((r) => r.reason instanceof AiBudgetExceededError)).toBe(true);
    const per = ok[0].value;
    expect(ok.length * per).toBeLessThanOrEqual(10_000);
    const day = await prisma.platformSetting.findUnique({ where: { key: ledgerKeys('feed').day } });
    const counters = parseLedger(day?.value);
    expect(counters.costMicroUsd).toBe(ok.length * per);
    expect(counters.costMicroUsd).toBeLessThanOrEqual(10_000);
    expect(counters.reservations).toBe(ok.length);
  });

  it('GÖREV 07.1: başarısız AI çağrısında tahmini maliyet defterde kalır', async () => {
    const { reserveAiBudget, recordAiCall, ledgerKeys, parseLedger } = await import('@/lib/ai/usage');
    await prisma.platformSetting.deleteMany({ where: { key: { startsWith: 'ai_usage:feed:' } } });
    const est = await reserveAiBudget('feed', { model: 'gpt-4o-mini', promptChars: 3000, maxTokens: 1000 });
    await recordAiCall({ scope: 'feed', model: 'gpt-4o-mini', usage: null, promptChars: 3000, failed: true, reservedMicro: est });
    const day = parseLedger((await prisma.platformSetting.findUnique({ where: { key: ledgerKeys('feed').day } }))?.value);
    expect(day.costMicroUsd).toBe(est);
    expect(day.failures).toBe(1);
    expect(day.usageUnknown).toBe(1);
    // Başarılı çağrı gerçek maliyete göre düzeltilir
    const est2 = await reserveAiBudget('feed', { model: 'gpt-4o-mini', promptChars: 3000, maxTokens: 1000 });
    await recordAiCall({
      scope: 'feed',
      model: 'gpt-4o-mini',
      usage: { inputTokens: 100, outputTokens: 50 },
      promptChars: 3000,
      maxTokens: 1000,
      reservedMicro: est2
    });
    const day2 = parseLedger((await prisma.platformSetting.findUnique({ where: { key: ledgerKeys('feed').day } }))?.value);
    expect(day2.costMicroUsd).toBe(est + Math.ceil((100 * 0.15 + 50 * 0.6)));
  });

  it('GÖREV 07.1: kuyruk öğesi atomik sahiplenilir; yarıda kalan öğe güvenle kurtarılır', async () => {
    const { processEditorialQueueItem, recoverStuckQueueItems, MAX_QUEUE_ATTEMPTS } = await import('@/lib/services/feed-editorial');
    const aiEditor = await import('@/lib/feed/ai-editor');
    const rewrite = vi.mocked(aiEditor.rewriteDiscoveryItem);
    rewrite.mockClear();
    const q = await prisma.feedEditorialQueue.create({
      data: {
        sourceUrl: `https://example.org/haber/claim-${Date.now()}`,
        sourceTitle: 'Örnek Grup İzmir konseri açıklandı',
        sourceSnippet: Array(40).fill('olgu').join(' '),
        sourceName: 'IT',
        contentHash: `it07-claim-${Date.now()}`,
        status: 'pending',
        stage: 'discovery',
        aiAnalysis: { sourceId: 'it', license: 'facts_only', rights: { autoFetch: true, metadata: true, aiProcessing: true, originalArticle: true }, scope: { verdict: 'in_scope', score: 4, categories: ['konser'], reason: 't' } }
      }
    });
    const [a, b] = await Promise.all([processEditorialQueueItem(q.id), processEditorialQueueItem(q.id)]);
    const produced = [a, b].filter((r) => r.postId);
    expect(produced.length).toBe(1);
    expect(rewrite).toHaveBeenCalledTimes(1);
    const postId = produced[0].postId!;
    await prisma.feedPost.update({ where: { id: postId }, data: { slug: `it07-claim-${postId}` } });

    // Yarıda kalmış öğe: deneme hakkı varsa pending, yoksa failed
    const stuck = await prisma.feedEditorialQueue.create({
      data: {
        sourceUrl: `https://example.org/haber/stuck-${Date.now()}`,
        sourceTitle: 'Yarıda kalan',
        contentHash: `it07-stuck-${Date.now()}`,
        status: 'processing',
        aiAnalysis: { attempts: 1 }
      }
    });
    const exhausted = await prisma.feedEditorialQueue.create({
      data: {
        sourceUrl: `https://example.org/haber/exh-${Date.now()}`,
        sourceTitle: 'Hakkı bitmiş',
        contentHash: `it07-exh-${Date.now()}`,
        status: 'processing',
        aiAnalysis: { attempts: MAX_QUEUE_ATTEMPTS }
      }
    });
    const later = new Date(Date.now() + 16 * 60_000);
    const rec = await recoverStuckQueueItems(later);
    expect(rec.requeued).toBeGreaterThanOrEqual(1);
    expect(rec.failed).toBeGreaterThanOrEqual(1);
    expect((await prisma.feedEditorialQueue.findUniqueOrThrow({ where: { id: stuck.id } })).status).toBe('pending');
    expect((await prisma.feedEditorialQueue.findUniqueOrThrow({ where: { id: exhausted.id } })).status).toBe('failed');
  });

  it('GÖREV 07.1: yetersiz kaynak bilgisiyle otomatik AI taslağı üretilmez', async () => {
    const { processEditorialQueueItem } = await import('@/lib/services/feed-editorial');
    const q = await prisma.feedEditorialQueue.create({
      data: {
        sourceUrl: `https://example.org/haber/short-${Date.now()}`,
        sourceTitle: 'Kısa bir duyuru yapıldı',
        sourceSnippet: 'Çok kısa.',
        sourceName: 'IT',
        contentHash: `it07-short-${Date.now()}`,
        status: 'pending',
        aiAnalysis: { sourceId: 'it', license: 'facts_only', rights: { autoFetch: true, metadata: true, aiProcessing: true, originalArticle: true } }
      }
    });
    expect((await processEditorialQueueItem(q.id)).skipped).toMatch(/yetersiz/);
    const row = await prisma.feedEditorialQueue.findUniqueOrThrow({ where: { id: q.id } });
    expect(row.status).toBe('pending');
    expect((row.aiAnalysis as Record<string, unknown>).signalOnly).toBe(true);
  });
});
