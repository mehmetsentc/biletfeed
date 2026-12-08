import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import {
  analyzeDiscoveryItem,
  hashDiscoveryContent,
  rewriteDiscoveryItem,
  type DiscoveredItem
} from '@/lib/feed/ai-editor';
import { editorMetaForStorage } from '@/lib/feed/editors';
import { createFeedPostFromDraft } from '@/lib/services/feed';
import type { EditorialQueueItem } from '@/lib/feed/types';
import { discoverViaTavily } from '@/lib/feed/discovery/tavily';
import { fetchRssSourceItems } from '@/lib/feed/discovery/rss';
import {
  canAutoDraft,
  canFetch,
  canManualDraft,
  canUseSourceImage,
  findSourceByName,
  resolveSearchQuery,
  toRssSource,
  type NewsLicense,
  type NewsRights
} from '@/lib/feed/news-sources';
import { scoreEditorialScope, SCOPE_TO_DEFAULT_CATEGORY, SCOPE_TO_FEED_SECTION, type ScopeCategory, type ScopeResult } from '@/lib/feed/scope';
import { canonicalizeUrl, classifyStoryRelation, type StoryRef, type StoryRelation } from '@/lib/feed/dedupe';
import { checkDraftAgainstSource } from '@/lib/feed/fact-check';
import { bumpLedger, estimateCostMicroUsd, AiBudgetExceededError } from '@/lib/ai/usage';
import { loadNewsSources, recordNewsSourceRun, type NewsSourceRuntime } from '@/lib/services/feed-sources';
import { matchFeedEntities } from '@/lib/services/feed-entities';
import { Prisma, type FeedPostType } from '@prisma/client';

/** Kuyruk kaydında (aiAnalysis) tutulan keşif bağlamı */
export type QueueDiscoveryMeta = {
  sourceId: string;
  license: NewsLicense;
  /** Kuyruğa alındığı andaki hak matrisi (anlık görüntü) */
  rights?: NewsRights;
  canonicalUrl: string | null;
  scope: Pick<ScopeResult, 'verdict' | 'score' | 'categories' | 'reason'>;
  relation: StoryRelation;
  /** true → yalnızca sinyal; otomatik AI taslağı üretilmez */
  signalOnly: boolean;
  eventId?: string | null;
};

export async function enqueueDiscoveryItem(
  item: DiscoveredItem,
  meta?: QueueDiscoveryMeta
): Promise<{ id: string; duplicate: boolean }> {
  await ensureDbConnection();
  const contentHash = hashDiscoveryContent(item);

  const existing = await prisma.feedEditorialQueue.findUnique({
    where: { contentHash }
  });
  if (existing) {
    return { id: existing.id, duplicate: true };
  }

  const row = await prisma.feedEditorialQueue.create({
    data: {
      sourceUrl: item.sourceUrl,
      sourceTitle: item.sourceTitle,
      sourceSnippet: item.sourceSnippet,
      sourceName: item.sourceName,
      contentHash,
      status: 'pending',
      stage: meta ? 'analysis' : 'discovery',
      ...(meta ? { aiAnalysis: meta as unknown as Prisma.InputJsonValue } : {})
    }
  });
  return { id: row.id, duplicate: false };
}

function readQueueMeta(value: Prisma.JsonValue): Partial<QueueDiscoveryMeta> & Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Partial<QueueDiscoveryMeta> & Record<string, unknown>)
    : {};
}

const SCOPE_CONTENT_TYPE: Array<[string, FeedPostType]> = [
  ['festival', 'festival_news'],
  ['konser', 'concert_news'],
  ['iptal-erteleme', 'concert_news'],
  ['video', 'video_story'],
  ['muzik', 'music_news'],
  ['elektronik', 'music_news']
];

function contentTypeFromScope(categories: string[] | undefined): FeedPostType {
  for (const [cat, type] of SCOPE_CONTENT_TYPE) if (categories?.includes(cat)) return type;
  return 'entertainment_news';
}

/**
 * Kuyruk öğesini taslağa çevirir.
 *  - Kaynak izni: sinyal (unverified) öğeler yalnızca editör elle isterse (manual) taslağa döner
 *    ve "yalnızca olgu, kaynak görseli yok" kuralıyla yazılır; not_permitted asla.
 *  - Kapsam: ön filtre kapsam dışı → AI'a gitmeden reddedilir; belirsiz → kısa AI analizi.
 *  - Taslak her zaman `review`; olgu/telif kontrolü sonucu taslağa yazılır.
 */
export async function processEditorialQueueItem(
  queueId: string,
  options: { manual?: boolean; actorUid?: string; sources?: NewsSourceRuntime[] } = {}
): Promise<{ postId?: string; skipped?: string }> {
  await ensureDbConnection();
  const item = await prisma.feedEditorialQueue.findUnique({ where: { id: queueId } });
  if (!item || item.status !== 'pending') {
    return { skipped: 'Öğe bulunamadı veya işlenmiş' };
  }

  const meta = readQueueMeta(item.aiAnalysis);
  let license: NewsLicense = meta.license ?? 'unverified';
  let sourceId = meta.sourceId ?? null;
  let rights: Partial<NewsRights> | null = meta.rights && typeof meta.rights === 'object' ? meta.rights : null;
  if (!meta.license || !rights) {
    // Eski kuyruk kayıtlarında hak anlık görüntüsü yok → kaynağın GÜNCEL hakları; kaynak bulunamazsa haklar kapalı.
    const sources = options.sources ?? (await loadNewsSources());
    const src = (sourceId ? sources.find((s) => s.id === sourceId) : undefined) ?? findSourceByName(sources, item.sourceName);
    if (src) {
      if (!meta.license) license = src.license;
      sourceId = src.id;
      rights = src.rights;
    }
  }
  // Kuyruğa alındıktan sonra kaynak izni daraltıldıysa daha kısıtlayıcı olan geçerlidir.
  const caps = { license, rights };

  if (!canManualDraft(caps)) {
    return { skipped: 'Kaynak hakları AI işleme / özgün haber üretimine izin vermiyor — taslak üretilmez' };
  }
  if (!canAutoDraft(caps) && !options.manual) {
    return { skipped: 'Sinyal kaynağı — taslak yalnızca editör isteğiyle üretilir' };
  }

  // GÖREV 07.1 — Yetersiz kaynak bilgisi: otomatik AI taslağı yerine editör incelemesi.
  if (!options.manual && !hasSufficientSourceFacts(item.sourceTitle, item.sourceSnippet)) {
    await prisma.feedEditorialQueue.updateMany({
      where: { id: queueId, status: 'pending' },
      data: {
        aiAnalysis: { ...meta, signalOnly: true, insufficientSource: true } as Prisma.InputJsonValue,
        errorMessage: 'Kaynak bilgisi yetersiz — AI taslağı yerine editör incelemesi'
      }
    });
    return { skipped: 'Kaynak bilgisi yetersiz — editör incelemesine bırakıldı' };
  }

  // GÖREV 07.1 — Aynı öğe için tekrarlanan ücretli AI çağrısı yok:
  // en fazla MAX_QUEUE_ATTEMPTS deneme; sahiplenme atomik (iki örnek aynı öğeyi işleyemez).
  const previousAttempts = Number(meta.attempts ?? 0) || 0;
  if (previousAttempts >= MAX_QUEUE_ATTEMPTS) {
    await prisma.feedEditorialQueue.updateMany({
      where: { id: queueId, status: 'pending' },
      data: { status: 'failed', errorMessage: 'Deneme sınırı aşıldı — editör incelemesi gerekli', processedAt: new Date() }
    });
    return { skipped: 'Deneme sınırı aşıldı' };
  }
  const claimed = await prisma.feedEditorialQueue.updateMany({
    where: { id: queueId, status: 'pending' },
    data: {
      status: 'processing',
      stage: 'duplicate_check',
      aiAnalysis: { ...meta, attempts: previousAttempts + 1, claimedAt: new Date().toISOString() } as Prisma.InputJsonValue
    }
  });
  if (claimed.count === 0) return { skipped: 'Öğe başka bir işlem tarafından sahiplenildi' };

  let inputTokens = 0;
  let outputTokens = 0;
  let costMicroUsd = 0;
  const addUsage = (model: string, usage: { inputTokens: number | null; outputTokens: number | null } | undefined, maxTokens: number, promptChars: number) => {
    const u = usage ?? { inputTokens: null, outputTokens: null };
    inputTokens += u.inputTokens ?? 0;
    outputTokens += u.outputTokens ?? 0;
    costMicroUsd += estimateCostMicroUsd(model, u, { promptChars, maxTokens }).micro;
  };

  try {
    const discovery: DiscoveredItem = {
      sourceUrl: item.sourceUrl,
      sourceTitle: item.sourceTitle,
      sourceSnippet: item.sourceSnippet ?? undefined,
      sourceName: item.sourceName ?? undefined
    };

    // 1) Kapsam ön filtresi (ücretsiz)
    const scope =
      meta.scope ?? scoreEditorialScope({ title: item.sourceTitle, snippet: item.sourceSnippet });
    if (license !== 'owned' && scope.verdict === 'out_of_scope') {
      await prisma.feedEditorialQueue.update({
        where: { id: queueId },
        data: {
          status: 'rejected',
          stage: 'analysis',
          processedAt: new Date(),
          errorMessage: `Kapsam dışı: ${scope.reason}`,
          aiAnalysis: { ...meta, scope } as Prisma.InputJsonValue
        }
      });
      await bumpLedger('feed', { prefilterRejected: 1 });
      return { skipped: scope.reason };
    }

    // 2) Belirsizse kısa AI analizi; kapsamdaysa AI analizine gerek yok
    let contentType: FeedPostType = contentTypeFromScope(scope.categories);
    let aiReason: string | null = null;
    if (license !== 'owned' && scope.verdict === 'uncertain') {
      const analysis = await analyzeDiscoveryItem(discovery);
      if (analysis.model) addUsage(analysis.model, analysis.usage, 400, item.sourceTitle.length + (item.sourceSnippet?.length ?? 0) + 2000);
      aiReason = analysis.reason;
      if (!analysis.isRelevant) {
        await prisma.feedEditorialQueue.update({
          where: { id: queueId },
          data: {
            status: 'rejected',
            stage: 'analysis',
            aiAnalysis: { ...meta, scope, ai: analysis, cost: { inputTokens, outputTokens, costMicroUsd } } as Prisma.InputJsonValue,
            processedAt: new Date(),
            errorMessage: analysis.reason
          }
        });
        await bumpLedger('feed', { aiRejected: 1 });
        return { skipped: analysis.reason };
      }
      contentType = analysis.contentType;
    }

    await prisma.feedEditorialQueue.update({
      where: { id: queueId },
      data: { stage: 'rewrite' }
    });

    // 3) Olgu-temelli yeniden yazım
    const draft = await rewriteDiscoveryItem(discovery, contentType);
    addUsage(draft.meta.model, draft.meta.usage, 1500, 6000);

    // 4) Olgu/telif kontrolü — sonuç taslağa yazılır; uyarılı taslak otomatik yayına gidemez
    const factCheck = checkDraftAgainstSource(
      { title: draft.title, summary: draft.summary, content: draft.content },
      `${item.sourceTitle}\n${item.sourceSnippet ?? ''}`
    );

    await prisma.feedEditorialQueue.update({
      where: { id: queueId },
      data: { stage: 'seo' }
    });

    const allowSourceImage = canUseSourceImage(caps);
    const eventId = typeof meta.eventId === 'string' ? meta.eventId : undefined;
    const post = await createFeedPostFromDraft({
      title: draft.title,
      headline: draft.headline,
      summary: draft.summary,
      content: draft.content,
      excerpt: draft.excerpt,
      contentType: draft.contentType,
      coverImage: '',
      tags: draft.tags,
      sourceUrl: item.sourceUrl,
      sourceName: item.sourceName ?? undefined,
      sourceAttribution: item.sourceName ? `Kaynak: ${item.sourceName}` : undefined,
      seo: {
        title: draft.seoTitle,
        description: draft.seoDescription,
        ...(draft.seoKeywords?.length ? { keywords: draft.seoKeywords } : {})
      },
      aiProvider: draft.meta.provider,
      aiModel: draft.meta.model,
      aiMetadata: {
        ...editorMetaForStorage(draft.meta),
        isFeaturedSuggested: draft.isFeatured,
        sourceId,
        sourceLicense: license,
        sourceRights: rights ?? null,
        factCheck,
        scope: { verdict: scope.verdict, categories: scope.categories },
        relation: meta.relation ?? { kind: 'new' },
        cost: { inputTokens, outputTokens, costMicroUsd },
        ...(aiReason ? { aiScopeReason: aiReason } : {}),
        ...(options.manual ? { manualDraftBy: options.actorUid ?? null } : {})
      },
      readingTimeMinutes: draft.readingTimeMinutes,
      artistName: draft.artistName,
      eventId,
      feedCategoryId: await resolveSectionCategoryId(scope.categories),
      status: 'review',
      // İzni doğrulanmamış kaynağın görseli hiç çekilmez; yalnızca BiletFeed marka kapağı
      coverPolicy: allowSourceImage ? 'source_then_branded' : 'branded_only'
    });

    // Kapak hakkı: kaynak og:image'ı yalnızca izinli sınıflarda kullanılabilir
    const created = await prisma.feedPost.findUnique({ where: { id: post.id }, select: { aiMetadata: true } });
    const createdMeta = readQueueMeta(created?.aiMetadata ?? {});
    const coverRights =
      createdMeta.coverSource === 'branded'
        ? 'branded'
        : createdMeta.coverSource === 'source_og'
          ? license === 'owned'
            ? 'own'
            : 'licensed_source'
          : 'unverified';
    await prisma.feedPost.update({
      where: { id: post.id },
      data: { aiMetadata: { ...createdMeta, coverRights } as Prisma.InputJsonValue }
    });

    // 5) Sanatçı / etkinlik eşleşmesi (yalnızca kesin eşleşmeler bağlanır)
    await matchFeedEntities(post.id).catch(() => undefined);

    await prisma.feedEditorialQueue.update({
      where: { id: queueId },
      data: {
        status: 'completed',
        stage: 'review',
        postId: post.id,
        processedAt: new Date(),
        aiAnalysis: { ...meta, sourceId, license, scope, cost: { inputTokens, outputTokens, costMicroUsd } } as Prisma.InputJsonValue
      }
    });
    await bumpLedger('feed', { drafts: 1 });

    return { postId: post.id };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'İşlem başarısız';
    // Bütçe dolduysa öğe kaybolmasın: beklemeye geri döner
    const budget = err instanceof AiBudgetExceededError;
    // Bütçe reddi çağrı YAPILMADAN olur → deneme sayılmaz (sayaç geri alınır).
    await prisma.feedEditorialQueue.update({
      where: { id: queueId },
      data: budget
        ? {
            status: 'pending',
            stage: 'analysis',
            errorMessage: message,
            aiAnalysis: { ...meta, attempts: previousAttempts } as Prisma.InputJsonValue
          }
        : { status: 'failed', errorMessage: message, processedAt: new Date() }
    });
    if (!budget) await bumpLedger('feed', { pipelineFailed: 1 });
    throw err;
  }
}

export async function listEditorialQueue(limit = 50): Promise<EditorialQueueItem[]> {
  await ensureDbConnection();
  // Bekleyen (pending) öğeler her zaman önce gösterilir — aksi halde yeni
  // eklenen ve hemen işlenen (completed) öğeler createdAt'e göre üstte kalır,
  // eski bekleyen birikim (backlog) listenin dışında kalır ve hiç görünmez.
  const [pending, others] = await Promise.all([
    prisma.feedEditorialQueue.findMany({
      where: { status: 'pending' },
      orderBy: { createdAt: 'asc' },
      take: limit,
      include: { post: { select: { slug: true, title: true, status: true } } }
    }),
    prisma.feedEditorialQueue.findMany({
      where: { NOT: { status: 'pending' } },
      orderBy: { createdAt: 'desc' },
      take: Math.max(limit - 20, 10),
      include: { post: { select: { slug: true, title: true, status: true } } }
    })
  ]);
  const rows = [...pending, ...others];

  return rows.map((row) => ({
    id: row.id,
    sourceUrl: row.sourceUrl,
    sourceTitle: row.sourceTitle,
    sourceSnippet: row.sourceSnippet,
    sourceName: row.sourceName,
    status: row.status,
    stage: row.stage,
    postId: row.postId,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    post: row.post
  }));
}

/**
 * Kapsam kategorisine karşılık gelen feed bölümü (kategori) VARSA taslağa bağlanır;
 * bölüm açılmadıysa mevcut varsayılan kategoriye (ör. konser-haberleri) düşer.
 * Kategori kaydı burada OLUŞTURULMAZ: bölümler admin tarafından tanımlanır.
 */
async function resolveSectionCategoryId(categories: ScopeCategory[]): Promise<string | undefined> {
  const slugs = [
    ...new Set([
      ...categories.map((c) => SCOPE_TO_FEED_SECTION[c]),
      ...categories.map((c) => SCOPE_TO_DEFAULT_CATEGORY[c])
    ].filter(Boolean))
  ];
  if (slugs.length === 0) return undefined;
  const rows = await prisma.feedCategory.findMany({
    where: { slug: { in: slugs }, isActive: true, deletedAt: null },
    select: { id: true, slug: true }
  });
  for (const slug of slugs) {
    const hit = rows.find((r) => r.slug === slug);
    if (hit) return hit.id;
  }
  return undefined;
}

export type DiscoveryMode = 'fetch_only' | 'dry_run' | 'enqueue';

export type SourceDiscoveryReport = {
  id: string;
  name: string;
  license: NewsLicense;
  fetched: number;
  inScope: number;
  uncertain: number;
  outOfScope: number;
  duplicates: number;
  updates: number;
  enqueued: number;
  signalOnly: boolean;
  error: string | null;
  sample: Array<{ title: string; url: string; verdict: string; relation: string }>;
};

type RawDiscovery = DiscoveredItem & { eventId?: string };

/** İç etkinlik haber değeri penceresi: yalnızca yeni yayınlanan etkinlikler duyuru konusudur. */
export const INTERNAL_EVENT_NEWS_WINDOW_DAYS = 7;

/**
 * BiletFeed'in kendi etkinlikleri (GÖREV 07.1): aynı etkinlik için her gün yeni
 * AI haberi üretilmez. Yalnızca son N günde oluşturulmuş, ileri tarihli,
 * daha önce haberi YAZILMAMIŞ ve kuyruğa ALINMAMIŞ etkinlikler aday olur.
 * Anlamlı gelişme (iptal/erteleme/yeni seans) editörün elle açacağı güncellemedir.
 */
async function fetchInternalEvents(limit: number): Promise<RawDiscovery[]> {
  const since = new Date(Date.now() - INTERNAL_EVENT_NEWS_WINDOW_DAYS * 86_400_000);
  const events = await prisma.event.findMany({
    where: {
      status: 'published',
      deletedAt: null,
      startDate: { gte: new Date() },
      createdAt: { gte: since },
      feedPosts: { none: {} }
    },
    select: { id: true, title: true, shortDescription: true, description: true, slug: true },
    orderBy: { createdAt: 'desc' },
    take: limit * 2
  });
  if (events.length === 0) return [];
  const urls = events.map((e) => `https://biletfeed.com/etkinlik/${e.slug}`);
  const queued = await prisma.feedEditorialQueue.findMany({
    where: { sourceUrl: { in: urls } },
    select: { sourceUrl: true }
  });
  const queuedSet = new Set(queued.map((q) => q.sourceUrl));
  return events
    .filter((event) => !queuedSet.has(`https://biletfeed.com/etkinlik/${event.slug}`))
    .slice(0, limit)
    .map((event) => ({
      sourceUrl: `https://biletfeed.com/etkinlik/${event.slug}`,
      sourceTitle: event.title,
      sourceSnippet: event.shortDescription ?? event.description.slice(0, 600),
      sourceName: 'BiletFeed',
      eventId: event.id
    }));
}

async function fetchSourceItems(source: NewsSourceRuntime, limit: number): Promise<RawDiscovery[]> {
  if (source.kind === 'internal') return fetchInternalEvents(limit);
  if (source.kind === 'rss') return fetchRssSourceItems(toRssSource(source), limit);
  const query = resolveSearchQuery(source);
  if (!query) return [];
  const res = await discoverViaTavily([query]);
  if (res.items.length === 0 && res.errors.length > 0) throw new Error(res.errors[0]);
  return res.items.slice(0, limit);
}

async function loadExistingStoryRefs(): Promise<StoryRef[]> {
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [queue, posts] = await Promise.all([
    prisma.feedEditorialQueue.findMany({
      where: { createdAt: { gte: since } },
      select: { id: true, sourceUrl: true, sourceTitle: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 800
    }),
    prisma.feedPost.findMany({
      where: { deletedAt: null, createdAt: { gte: since }, status: { notIn: ['rejected', 'archived'] } },
      select: { id: true, title: true, artistName: true, sourceUrl: true, eventId: true, createdAt: true, publishedAt: true },
      orderBy: { createdAt: 'desc' },
      take: 500
    })
  ]);
  return [
    ...posts.map((p) => ({
      id: `post:${p.id}`,
      title: p.title,
      artistName: p.artistName,
      date: p.publishedAt ?? p.createdAt,
      canonicalUrl: canonicalizeUrl(p.sourceUrl),
      eventId: p.eventId
    })),
    ...queue.map((q) => ({
      id: `queue:${q.id}`,
      title: q.sourceTitle,
      date: q.createdAt,
      canonicalUrl: canonicalizeUrl(q.sourceUrl)
    }))
  ];
}

/**
 * Kaynak kaydına göre keşif.
 *  - fetch_only: yalnızca çeker ve sınıflandırır; HİÇBİR veritabanı yazması yapmaz.
 *  - dry_run:    fetch_only + tekrar/güncelleme analizi (mevcut kayıtlar OKUNUR); yazma yok.
 *  - enqueue:    uygun öğeleri kuyruğa yazar ve kaynağın son çalışma durumunu kaydeder.
 * `sourceIds` verilirse (admin testi) pasif kaynaklar da fetch_only/dry_run ile denenebilir;
 * not_permitted kaynaklar hiçbir modda çekilmez.
 */
export async function discoverFromNewsSources(options: {
  mode: DiscoveryMode;
  sourceIds?: string[];
  perSourceLimit?: number;
  deadlineAt?: number;
}): Promise<{ mode: DiscoveryMode; reports: SourceDiscoveryReport[]; enqueued: number }> {
  await ensureDbConnection();
  const sources = await loadNewsSources();
  const limit = Math.min(Math.max(options.perSourceLimit ?? 15, 1), 30);
  const selected = sources.filter((s) => {
    if (s.license === 'not_permitted') return false;
    if (options.sourceIds) return options.sourceIds.includes(s.id) && (options.mode !== 'enqueue' || canFetch(s));
    return canFetch(s);
  });
  const existing = options.mode === 'fetch_only' ? [] : await loadExistingStoryRefs();
  const reports: SourceDiscoveryReport[] = [];
  let totalEnqueued = 0;

  for (const source of selected) {
    if (options.deadlineAt && Date.now() > options.deadlineAt) break;
    const report: SourceDiscoveryReport = {
      id: source.id,
      name: source.name,
      license: source.license,
      fetched: 0,
      inScope: 0,
      uncertain: 0,
      outOfScope: 0,
      duplicates: 0,
      updates: 0,
      enqueued: 0,
      signalOnly: !canAutoDraft(source),
      error: null,
      sample: []
    };
    let items: RawDiscovery[] = [];
    try {
      items = await fetchSourceItems(source, limit);
      report.fetched = items.length;
    } catch (err) {
      report.error = err instanceof Error ? err.message : String(err);
      if (options.mode === 'enqueue') await recordNewsSourceRun(source, { ok: false, fetched: 0, error: report.error });
      reports.push(report);
      continue;
    }

    for (const item of items) {
      const scope =
        source.license === 'owned'
          ? ({ verdict: 'in_scope', score: 10, categories: ['konser'], reason: 'BiletFeed etkinliği', excludedBy: [] } as ScopeResult)
          : scoreEditorialScope({ title: item.sourceTitle, snippet: item.sourceSnippet });
      if (scope.verdict === 'in_scope') report.inScope += 1;
      else if (scope.verdict === 'uncertain') report.uncertain += 1;
      else report.outOfScope += 1;

      const canonicalUrl = canonicalizeUrl(item.sourceUrl);
      const relation: StoryRelation =
        options.mode === 'fetch_only'
          ? { kind: 'new' }
          : classifyStoryRelation(
              { id: 'candidate', title: item.sourceTitle, snippet: item.sourceSnippet, date: new Date(), canonicalUrl, eventId: item.eventId ?? null },
              existing
            );
      if (relation.kind === 'duplicate') report.duplicates += 1;
      if (relation.kind === 'update') report.updates += 1;

      if (report.sample.length < 8) {
        report.sample.push({ title: item.sourceTitle.slice(0, 160), url: item.sourceUrl, verdict: scope.verdict, relation: relation.kind });
      }

      if (options.mode !== 'enqueue') continue;
      if (scope.verdict === 'out_of_scope' || relation.kind === 'duplicate') continue;
      try {
        const res = await enqueueDiscoveryItem(item, {
          sourceId: source.id,
          license: source.license,
          rights: source.rights,
          canonicalUrl,
          scope: { verdict: scope.verdict, score: scope.score, categories: scope.categories, reason: scope.reason },
          relation: relation.kind === 'update' ? { ...relation, of: relation.of } : relation,
          signalOnly: !canAutoDraft(source),
          eventId: item.eventId ?? null
        });
        if (!res.duplicate) {
          report.enqueued += 1;
          // Aynı çalıştırmada aynı haberin ikinci kez kuyruğa girmesini önle
          existing.unshift({ id: `queue:${res.id}`, title: item.sourceTitle, date: new Date(), canonicalUrl, eventId: item.eventId ?? null });
        } else {
          report.duplicates += 1;
        }
      } catch (err) {
        report.error = `Kuyruk hatası: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    if (options.mode === 'enqueue') {
      totalEnqueued += report.enqueued;
      await recordNewsSourceRun(source, { ok: true, fetched: report.fetched });
      await bumpLedger('feed', {
        discovered: report.enqueued,
        prefilterRejected: report.outOfScope,
        duplicates: report.duplicates
      });
    }
    reports.push(report);
  }

  return { mode: options.mode, reports, enqueued: totalEnqueued };
}

/** Geriye uyum: yalnızca BiletFeed etkinliklerinden keşif (kuyruğa yazar). */
export async function discoverFromPublishedEvents(limit = 5): Promise<number> {
  const res = await discoverFromNewsSources({ mode: 'enqueue', sourceIds: ['biletfeed-events'], perSourceLimit: limit });
  return res.enqueued;
}

/** Otomatik işlenebilir bekleyen öğeler (sinyal öğeleri hariç). */
/** Otomatik taslak için asgari kaynak: başlık + en az ~25 kelimelik özet. */
export function hasSufficientSourceFacts(title: string, snippet: string | null | undefined): boolean {
  const words = (snippet ?? '').trim().split(/\s+/).filter(Boolean).length;
  return title.trim().length >= 10 && words >= 25;
}

/** Bir kuyruk öğesi için en fazla AI işleme denemesi */
export const MAX_QUEUE_ATTEMPTS = 2;
/** Bu süreden uzun `processing` kalan öğe kesintiye uğramış sayılır */
export const QUEUE_PROCESSING_STALE_MS = 15 * 60_000;

/**
 * Kesintiye uğramış (ör. fonksiyon zaman aşımı) `processing` öğelerini güvenle kurtarır:
 * deneme hakkı kalan → `pending`; kalmayan → `failed` (tekrar ücretli çağrı yok).
 * Her öğe koşullu güncellenir (updatedAt eşleşmesi) — eşzamanlı işleyiciyle yarışmaz.
 */
export async function recoverStuckQueueItems(now = new Date()): Promise<{ requeued: number; failed: number }> {
  const stale = await prisma.feedEditorialQueue.findMany({
    where: { status: 'processing', updatedAt: { lt: new Date(now.getTime() - QUEUE_PROCESSING_STALE_MS) } },
    select: { id: true, updatedAt: true, aiAnalysis: true },
    take: 100
  });
  let requeued = 0;
  let failed = 0;
  for (const row of stale) {
    const meta = readQueueMeta(row.aiAnalysis);
    const attempts = Number(meta.attempts ?? 0) || 0;
    const exhausted = attempts >= MAX_QUEUE_ATTEMPTS;
    const res = await prisma.feedEditorialQueue.updateMany({
      where: { id: row.id, status: 'processing', updatedAt: row.updatedAt },
      data: exhausted
        ? { status: 'failed', errorMessage: 'İşlem yarıda kaldı ve deneme sınırı doldu — editör incelemesi gerekli', processedAt: now }
        : { status: 'pending', stage: 'analysis', errorMessage: 'İşlem yarıda kaldı — yeniden kuyruğa alındı' }
    });
    if (res.count) {
      if (exhausted) failed += 1;
      else requeued += 1;
    }
  }
  return { requeued, failed };
}

export function autoDraftablePendingWhere(since?: Date): Prisma.FeedEditorialQueueWhereInput {
  return {
    status: 'pending',
    ...(since ? { createdAt: { gte: since } } : {}),
    NOT: { aiAnalysis: { path: ['signalOnly'], equals: true } }
  };
}

export async function runEditorialPipeline(
  batchSize = 3,
  includeExternal = false
): Promise<{
  discovered: number;
  reports: SourceDiscoveryReport[];
  processed: number;
  errors: string[];
}> {
  const errors: string[] = [];
  const disc = await discoverFromNewsSources({
    mode: 'enqueue',
    ...(includeExternal ? {} : { sourceIds: ['biletfeed-events'] }),
    perSourceLimit: includeExternal ? 15 : batchSize
  });
  for (const r of disc.reports) if (r.error) errors.push(`${r.name}: ${r.error}`);

  const pending = await prisma.feedEditorialQueue.findMany({
    where: autoDraftablePendingWhere(),
    orderBy: { createdAt: 'desc' },
    take: batchSize
  });

  let processed = 0;
  for (const item of pending) {
    try {
      const r = await processEditorialQueueItem(item.id);
      if (r.postId) processed += 1;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      if (err instanceof AiBudgetExceededError) break;
    }
  }

  return { discovered: disc.enqueued, reports: disc.reports, processed, errors };
}
