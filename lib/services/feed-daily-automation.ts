import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { aiChat } from '@/lib/ai/client';
import { isMissingFeedCoverImage } from '@/lib/feed/constants';
import { pickUniqueStories, type DedupeCandidate } from '@/lib/feed/dedupe';
import {
  isAlreadyNormalized,
  normalizeRemoteImageToStorage
} from '@/lib/images/normalize-remote-image';
import { publishFeedPost } from '@/lib/services/feed';
import {
  discoverFromExternalSources,
  discoverFromPublishedEvents,
  processEditorialQueueItem
} from '@/lib/services/feed-editorial';

/**
 * Günlük feed otomasyonu (cron: günde bir kez).
 *
 * 1) Keşif: BiletFeed etkinlikleri + harici kaynaklar (Tavily/RSS) → kuyruk
 * 2) Ön eleme: son yayınlarla aynı olan kuyruk öğeleri AI'a gitmeden elenir
 * 3) AI editör: en yeni kuyruk öğeleri taslağa çevrilir (review)
 * 4) Tekrar eleme: sezgisel + AI editör kontrolü (aynı haber → rejected)
 * 5) Görsel eleme: gerçek kapak görseli olmayan / kalıcı hale getirilemeyen atlanır
 * 6) Kalan uygun haberlerden en yeni N tanesi yayınlanır (günlük kota)
 *
 * Temizlik: CANDIDATE_WINDOW_DAYS'ten eski bekleyen kuyruk öğeleri kapatılır ve
 * yayınlanmamış AI taslakları silinir (soft delete); elenen tekrarlar da silinir.
 * Böylece kuyruk ve inceleme listesi her gün yalnızca güncel adayları içerir.
 * Admin'in elle yazdığı taslaklara (aiProvider yok) dokunulmaz.
 *
 * Kapatmak için: FEED_DAILY_AUTOPUBLISH=off. Kota: FEED_DAILY_PUBLISH_LIMIT (vars. 10).
 */

export const DAILY_PUBLISH_LIMIT_DEFAULT = 10;
const CANDIDATE_WINDOW_DAYS = 3;
const DEDUPE_LOOKBACK_DAYS = 30;
const MAX_QUEUE_PROCESS = 15;
const QUEUE_SCAN_LIMIT = 60;
const TIME_BUDGET_MS = 250_000;
const PROCESS_BUDGET_MS = 160_000;

export type DailyFeedAutomationResult = {
  enabled: boolean;
  staleQueueClosed: number;
  staleDraftsDeleted: number;
  discovered: number;
  queueDuplicates: number;
  processed: number;
  publishedDuplicatesArchived: number;
  duplicatesRejected: number;
  aiDuplicatesRejected: number;
  skippedNoImage: number;
  published: number;
  publishedTitles: string[];
  quota: number;
  errors: string[];
};

function resolveDailyLimit(override?: number): number {
  const raw = override ?? Number(process.env.FEED_DAILY_PUBLISH_LIMIT ?? DAILY_PUBLISH_LIMIT_DEFAULT);
  if (!Number.isFinite(raw)) return DAILY_PUBLISH_LIMIT_DEFAULT;
  return Math.min(Math.max(Math.floor(raw), 0), 50);
}

/** İstanbul saatine göre bugünün başlangıcı (UTC+3, yaz saati yok) */
export function startOfIstanbulDay(now = new Date()): Date {
  const shifted = new Date(now.getTime() + 3 * 3_600_000);
  shifted.setUTCHours(0, 0, 0, 0);
  return new Date(shifted.getTime() - 3 * 3_600_000);
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 86_400_000);
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Kapak gerçek bir görsel mi ve kendi depomuzda kalıcı mı? Değilse aynalamayı dener. */
async function ensureRealDurableCover(post: { id: string; coverImage: string }): Promise<boolean> {
  const cover = post.coverImage?.trim() ?? '';
  if (isMissingFeedCoverImage(cover)) return false;
  if (cover.startsWith('/') || isAlreadyNormalized(cover)) return true;
  const mirrored = await normalizeRemoteImageToStorage(cover, 'feed').catch(() => null);
  if (!mirrored || !isAlreadyNormalized(mirrored)) return false;
  await prisma.feedPost.update({ where: { id: post.id }, data: { coverImage: mirrored } });
  return true;
}

/**
 * AI editör: adaylar arasında, birbirinin ya da son yayınların tekrarı olanları bulur.
 * Hata/parse sorununda boş döner (sezgisel eleme zaten uygulanmış olur).
 */
async function aiFindDuplicateIds(
  candidates: Array<{ id: string; title: string }>,
  published: Array<{ title: string }>
): Promise<Set<string>> {
  if (candidates.length < 1) return new Set();
  const list = candidates.map((c, i) => `${i + 1}. ${c.title}`).join('\n');
  const recent = published.slice(0, 80).map((p) => `- ${p.title}`).join('\n') || '- (yok)';
  try {
    const result = await aiChat(
      [
        {
          role: 'system',
          content:
            'Sen bir haber editörüsün. Aynı olayı/duyuruyu anlatan haberleri tespit edersin. Yalnızca JSON döndür.'
        },
        {
          role: 'user',
          content: `Son yayınlanan haberler:
${recent}

Aday haberler:
${list}

Aday listesinde, son yayınlanan bir haberle AYNI olayı anlatan ya da listede kendisinden ÖNCE gelen bir adayla AYNI olayı anlatan adayların numaralarını ver. Aynı sanatçının farklı duyuruları farklı haberdir. Emin değilsen ekleme.
JSON: {"duplicates":[3,5]}`
        }
      ],
      { temperature: 0, maxTokens: 300 }
    );
    const match = result.content.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(match ? match[0] : result.content) as { duplicates?: unknown };
    const ids = new Set<string>();
    if (Array.isArray(parsed.duplicates)) {
      for (const n of parsed.duplicates) {
        const idx = Number(n) - 1;
        if (Number.isInteger(idx) && idx >= 0 && idx < candidates.length) ids.add(candidates[idx].id);
      }
    }
    return ids;
  } catch {
    return new Set();
  }
}

export async function runDailyFeedAutomation(
  options: { limit?: number; skipDiscovery?: boolean } = {}
): Promise<DailyFeedAutomationResult> {
  const startedAt = Date.now();
  const overBudget = () => Date.now() - startedAt > TIME_BUDGET_MS;
  const quota = resolveDailyLimit(options.limit);
  const result: DailyFeedAutomationResult = {
    enabled: process.env.FEED_DAILY_AUTOPUBLISH !== 'off',
    staleQueueClosed: 0,
    staleDraftsDeleted: 0,
    discovered: 0,
    queueDuplicates: 0,
    processed: 0,
    publishedDuplicatesArchived: 0,
    duplicatesRejected: 0,
    aiDuplicatesRejected: 0,
    skippedNoImage: 0,
    published: 0,
    publishedTitles: [],
    quota,
    errors: []
  };
  if (!result.enabled) return result;

  await ensureDbConnection();

  // Temizlik: eski bekleyen kuyruk ve yayınlanmamış AI taslakları
  const staleBefore = daysAgo(CANDIDATE_WINDOW_DAYS);
  const staleQueue = await prisma.feedEditorialQueue.updateMany({
    where: {
      createdAt: { lt: staleBefore },
      status: { in: ['pending', 'processing', 'failed'] }
    },
    data: { status: 'rejected', errorMessage: 'Süresi geçti (otomatik temizlik)', processedAt: new Date() }
  });
  result.staleQueueClosed = staleQueue.count;
  const staleDrafts = await prisma.feedPost.updateMany({
    where: {
      deletedAt: null,
      aiProvider: { not: null },
      OR: [
        { status: { in: ['discovered', 'processing', 'review'] }, createdAt: { lt: staleBefore } },
        { status: 'rejected' }
      ]
    },
    data: { deletedAt: new Date(), status: 'archived' }
  });
  result.staleDraftsDeleted = staleDrafts.count;

  // 0) Son yayınlar: tekrar kontrolünün referansı. Yayında zaten tekrar edenler arşivlenir
  //    (ilk yayınlanan kalır).
  const publishedRows = await prisma.feedPost.findMany({
    where: { status: 'published', deletedAt: null, publishedAt: { gte: daysAgo(DEDUPE_LOOKBACK_DAYS) } },
    select: { id: true, title: true, artistName: true, publishedAt: true },
    orderBy: { publishedAt: 'asc' }
  });
  const publishedSorted: DedupeCandidate[] = publishedRows.map((p) => ({
    id: p.id,
    title: p.title,
    artistName: p.artistName,
    date: p.publishedAt ?? new Date()
  }));
  const pubDedupe = pickUniqueStories(publishedSorted, []);
  if (pubDedupe.duplicates.length > 0) {
    await prisma.feedPost.updateMany({
      where: { id: { in: pubDedupe.duplicates.map((d) => d.item.id) }, status: 'published' },
      data: { status: 'archived' }
    });
    result.publishedDuplicatesArchived = pubDedupe.duplicates.length;
  }
  const published: DedupeCandidate[] = pubDedupe.unique;

  // 1) Keşif
  if (!options.skipDiscovery) {
    try {
      result.discovered += await discoverFromPublishedEvents(5);
    } catch (err) {
      result.errors.push(`Etkinlik keşfi: ${errMsg(err)}`);
    }
    try {
      const ext = await discoverFromExternalSources();
      result.discovered += ext.enqueued;
      result.errors.push(...ext.errors.slice(0, 5));
    } catch (err) {
      result.errors.push(`Harici keşif: ${errMsg(err)}`);
    }
  }

  // 2) Ön eleme: kuyruktaki tekrarlar AI maliyetine girmeden elenir
  const pending = await prisma.feedEditorialQueue.findMany({
    where: { status: 'pending', createdAt: { gte: daysAgo(CANDIDATE_WINDOW_DAYS) } },
    select: { id: true, sourceTitle: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: QUEUE_SCAN_LIMIT
  });
  const queueDedupe = pickUniqueStories(
    pending.map((q) => ({ id: q.id, title: q.sourceTitle, artistName: null, date: q.createdAt })),
    published
  );
  if (queueDedupe.duplicates.length > 0) {
    await prisma.feedEditorialQueue.updateMany({
      where: { id: { in: queueDedupe.duplicates.map((d) => d.item.id) }, status: 'pending' },
      data: { status: 'duplicate', stage: 'duplicate_check', processedAt: new Date() }
    });
    result.queueDuplicates = queueDedupe.duplicates.length;
  }

  // 3) AI editör: en yeni öğeleri taslağa çevir
  const processStart = Date.now();
  for (const item of queueDedupe.unique.slice(0, MAX_QUEUE_PROCESS)) {
    if (Date.now() - processStart > PROCESS_BUDGET_MS || overBudget()) break;
    try {
      const r = await processEditorialQueueItem(item.id);
      if (r.postId) result.processed += 1;
    } catch (err) {
      result.errors.push(`AI editör: ${errMsg(err)}`);
    }
  }

  // Bugün zaten yayınlanan kadar kotadan düş (manuel tetikleme kotayı aşmasın)
  const publishedToday = await prisma.feedPost.count({
    where: { status: 'published', deletedAt: null, publishedAt: { gte: startOfIstanbulDay() } }
  });
  const remainingQuota = Math.max(quota - publishedToday, 0);
  if (remainingQuota === 0) return result;

  // 4) Adaylar: son günlerin taslakları, en yeni önce; tekrarlar elenir
  const reviewRows = await prisma.feedPost.findMany({
    where: { status: 'review', deletedAt: null, createdAt: { gte: daysAgo(CANDIDATE_WINDOW_DAYS) } },
    select: { id: true, title: true, content: true, artistName: true, coverImage: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: 60
  });
  const candidates = reviewRows
    .filter((p) => p.title.trim() && p.content.trim())
    .map((p) => ({ ...p, date: p.createdAt }));
  const candDedupe = pickUniqueStories(candidates, published);
  if (candDedupe.duplicates.length > 0) {
    await prisma.feedPost.updateMany({
      where: { id: { in: candDedupe.duplicates.map((d) => d.item.id) }, status: 'review' },
      data: { status: 'archived', deletedAt: new Date() }
    });
    result.duplicatesRejected = candDedupe.duplicates.length;
  }

  // AI editör ikinci kontrol (anlamsal tekrar)
  const aiPool = candDedupe.unique.slice(0, 30);
  const aiDupes = await aiFindDuplicateIds(
    aiPool.map((c) => ({ id: c.id, title: c.title })),
    [...published].reverse()
  );
  if (aiDupes.size > 0) {
    await prisma.feedPost.updateMany({
      where: { id: { in: [...aiDupes] }, status: 'review' },
      data: { status: 'archived', deletedAt: new Date() }
    });
    result.aiDuplicatesRejected = aiDupes.size;
  }

  // 5-6) Görseli olanlardan en yeni N tanesini yayınla
  for (const post of candDedupe.unique) {
    if (result.published >= remainingQuota || overBudget()) break;
    if (aiDupes.has(post.id)) continue;
    try {
      if (!(await ensureRealDurableCover(post))) {
        result.skippedNoImage += 1;
        continue;
      }
      await publishFeedPost(post.id);
      result.published += 1;
      result.publishedTitles.push(post.title);
    } catch (err) {
      result.errors.push(`${post.title}: ${errMsg(err)}`);
    }
  }

  result.errors = result.errors.slice(0, 20);
  return result;
}
