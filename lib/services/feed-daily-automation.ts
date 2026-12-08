import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { aiChat } from '@/lib/ai/client';
import { isMissingFeedCoverImage } from '@/lib/feed/constants';
import { pickUniqueStories, type DedupeCandidate } from '@/lib/feed/dedupe';
import { isAlreadyNormalized } from '@/lib/images/normalize-remote-image';
import { enforceScheduledApproval, generateBrandedCoverForPost, publishFeedPost } from '@/lib/services/feed';
import {
  autoDraftablePendingWhere,
  discoverFromNewsSources,
  processEditorialQueueItem,
  recoverStuckQueueItems,
  type SourceDiscoveryReport
} from '@/lib/services/feed-editorial';
import { AiBudgetExceededError, bumpLedger, getBudgetStatus } from '@/lib/ai/usage';
import { autoPublishBlockReason, resolveAutoPublishPolicy } from '@/lib/feed/publish-policy';
import { publishCandidateFromMeta } from '@/lib/feed/post-meta';
import { acquireFeedLease, releaseFeedLease } from '@/lib/services/feed-job-lock';
import { isDatabaseWriteBlocked } from '@/lib/runtime/deployment-env';
import { loadNewsSources } from '@/lib/services/feed-sources';

/**
 * Günlük feed otomasyonu (cron: günde bir kez) — GÖREV 07.
 *
 * 1) Kilit: aynı anda tek çalıştırma (lease; çöken iş süre dolunca devralınır)
 * 2) Keşif: kaynak kaydındaki ETKİN kaynaklar (izin sınıfına göre) → kapsam ön
 *    filtresi + kanonik URL/başlık tekilleştirme → kuyruk
 * 3) AI editör: yalnızca otomatik taslağa uygun (sinyal olmayan) öğeler, bütçe
 *    dolana veya süre bitene kadar → `review` taslakları (olgu kontrolü ile)
 * 4) Tekrar eleme: incelemedeki taslaklar arasında aynı haber → `rejected`
 *    (duplicateOfId ile; SİLİNMEZ)
 * 5) Yayın: YALNIZCA otomatik yayın açıkça açıksa (FEED_DAILY_AUTOPUBLISH=on,
 *    production) ve haber otomatik kapıdan geçiyorsa. Varsayılan: kapalı —
 *    taslaklar editör onayını bekler.
 *
 * GÖREV 07.1 — AI adımları (2: taslak, 4: AI tekrar eleme) zamanlanmış cron'da
 * VARSAYILAN PASİFTİR; yalnızca `FEED_DAILY_AI_DRAFTS=on` iken veya admin işi elle
 * başlattığında (`manual: true`) çalışır. Kapalıyken keşif/kuyruk/zamanlanmış
 * yayın/sezgisel tekrar eleme sürer, ücretli AI çağrısı yapılmaz.
 *
 * Temizlik: süresi geçen bekleyen kuyruk öğeleri `rejected` olarak kapatılır.
 * Haberler (taslak veya yayında) bu iş tarafından silinmez/arşivlenmez.
 */

export const DAILY_PUBLISH_LIMIT_DEFAULT = 10;
const CANDIDATE_WINDOW_DAYS = 3;
const QUEUE_STALE_DAYS = 7;
const DEDUPE_LOOKBACK_DAYS = 30;
const MAX_QUEUE_PROCESS = 15;
const TIME_BUDGET_MS = 250_000;
const DISCOVERY_BUDGET_MS = 80_000;
const PROCESS_BUDGET_MS = 140_000;
const LEASE_TTL_MS = 290_000;

export type DailyFeedAutomationResult = {
  enabled: boolean;
  /** Bu çalıştırmada ücretli AI adımları açık mı ve neden */
  ai: { enabled: boolean; reason: string };
  skippedReason: string | null;
  autoPublish: { enabled: boolean; reason: string };
  budget: { ok: boolean; reason: string | null; daySpentUsd: number; monthSpentUsd: number } | null;
  staleQueueClosed: number;
  /** Yarıda kalmış `processing` öğeleri: yeniden kuyruğa / başarısız */
  queueRecovered: { requeued: number; failed: number };
  /** Editörün zamanladığı ve zamanı gelen haberler (durum 'published' yapılır) */
  scheduledPublished: number;
  /** Onayı geçersiz olduğu için incelemeye geri dönen zamanlanmış haberler */
  scheduledRevoked: number;
  discovered: number;
  sources: Array<Pick<SourceDiscoveryReport, 'id' | 'fetched' | 'enqueued' | 'outOfScope' | 'duplicates' | 'updates' | 'error'>>;
  processed: number;
  publishedDuplicatesDetected: number;
  duplicatesRejected: number;
  aiDuplicatesRejected: number;
  skippedNoImage: number;
  awaitingReview: number;
  published: number;
  publishedTitles: string[];
  quota: number;
  errors: string[];
};

/** Cron'da AI adımları yalnızca açık opt-in ile (tam olarak "on"); admin elle başlatırsa açık. */
export function resolveCronAiPolicy(
  manual: boolean,
  env: Record<string, string | undefined> = process.env
): { enabled: boolean; reason: string } {
  if (manual) return { enabled: true, reason: 'Admin tarafından elle başlatıldı' };
  const flag = (env.FEED_DAILY_AI_DRAFTS ?? '').trim().toLowerCase();
  if (flag === 'on') return { enabled: true, reason: 'FEED_DAILY_AI_DRAFTS=on' };
  return { enabled: false, reason: 'Zamanlanmış AI adımları pasif (FEED_DAILY_AI_DRAFTS≠on)' };
}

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

/** Kapak kendi depomuzda mı? Değilse yalnızca marka kapağı üretilir (üçüncü taraf görseli kopyalanmaz). */
async function ensureOwnDurableCover(post: { id: string; coverImage: string }): Promise<boolean> {
  const cover = post.coverImage?.trim() ?? '';
  if (!isMissingFeedCoverImage(cover) && (cover.startsWith('/') || isAlreadyNormalized(cover))) return true;
  const branded = await generateBrandedCoverForPost(post.id, { force: true }).catch(() => null);
  return Boolean(branded?.ok);
}

/**
 * AI editör: adaylar arasında, birbirinin ya da son yayınların tekrarı olanları bulur.
 * Hata/parse/bütçe sorununda boş döner (sezgisel eleme zaten uygulanmış olur).
 */
async function aiFindDuplicateIds(
  candidates: Array<{ id: string; title: string }>,
  published: Array<{ title: string }>
): Promise<Set<string>> {
  if (candidates.length < 2 && published.length === 0) return new Set();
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
      { temperature: 0, maxTokens: 300, usageScope: 'feed' }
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
  options: { limit?: number; skipDiscovery?: boolean; manual?: boolean } = {}
): Promise<DailyFeedAutomationResult> {
  const startedAt = Date.now();
  const overBudget = () => Date.now() - startedAt > TIME_BUDGET_MS;
  const quota = resolveDailyLimit(options.limit);
  const autoPublish = resolveAutoPublishPolicy();
  const result: DailyFeedAutomationResult = {
    enabled: process.env.FEED_DAILY_AUTOMATION !== 'off',
    ai: resolveCronAiPolicy(Boolean(options.manual)),
    skippedReason: null,
    autoPublish,
    budget: null,
    staleQueueClosed: 0,
    queueRecovered: { requeued: 0, failed: 0 },
    scheduledPublished: 0,
    scheduledRevoked: 0,
    discovered: 0,
    sources: [],
    processed: 0,
    publishedDuplicatesDetected: 0,
    duplicatesRejected: 0,
    aiDuplicatesRejected: 0,
    skippedNoImage: 0,
    awaitingReview: 0,
    published: 0,
    publishedTitles: [],
    quota,
    errors: []
  };
  if (!result.enabled) {
    result.skippedReason = 'FEED_DAILY_AUTOMATION=off';
    return result;
  }
  // Preview production veritabanını görür: hiçbir feed yazması yapılmaz
  if (isDatabaseWriteBlocked()) {
    result.enabled = false;
    result.skippedReason = 'Preview salt okunur (PREVIEW_DB_ISOLATED yok) — feed otomasyonu çalıştırılmadı';
    return result;
  }

  await ensureDbConnection();
  const lease = await acquireFeedLease('daily', LEASE_TTL_MS);
  if (!lease) {
    result.skippedReason = 'Başka bir feed otomasyonu çalışıyor (kilit) — tekrar çalıştırılmadı';
    return result;
  }

  try {
    // Temizlik: eski bekleyen kuyruk öğeleri kapatılır (haber silinmez)
    const staleQueue = await prisma.feedEditorialQueue.updateMany({
      where: {
        createdAt: { lt: daysAgo(QUEUE_STALE_DAYS) },
        status: { in: ['pending', 'processing'] }
      },
      data: { status: 'rejected', errorMessage: 'Süresi geçti (otomatik temizlik)', processedAt: new Date() }
    });
    result.staleQueueClosed = staleQueue.count;
    result.queueRecovered = await recoverStuckQueueItems().catch(() => ({ requeued: 0, failed: 0 }));

    // Zamanı gelen zamanlanmış haberler: YALNIZCA onay parmak izi hâlâ geçerliyse yayına
    // geçer; onaydan sonra değişmişse onay geri alınır ve haber incelemeye döner.
    const due = await prisma.feedPost.findMany({
      where: { status: 'scheduled', deletedAt: null, publishedAt: { lte: new Date() } },
      select: { id: true },
      take: 100
    });
    for (const { id } of due) {
      const revoked = await enforceScheduledApproval(id, 'Yayın anında onay doğrulanamadı');
      if (revoked) {
        result.scheduledRevoked += 1;
        continue;
      }
      const flipped = await prisma.feedPost.updateMany({
        where: { id, status: 'scheduled' },
        data: { status: 'published', editorialStage: 'publish' }
      });
      result.scheduledPublished += flipped.count;
    }

    // Referans: son yayınlar (yayında tekrar edenler yalnızca RAPORLANIR, değiştirilmez)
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
    result.publishedDuplicatesDetected = pubDedupe.duplicates.length;
    const published: DedupeCandidate[] = pubDedupe.unique;

    // 1) Keşif (kaynak kaydı + izin + kapsam + tekilleştirme)
    if (!options.skipDiscovery) {
      try {
        const disc = await discoverFromNewsSources({
          mode: 'enqueue',
          deadlineAt: Date.now() + DISCOVERY_BUDGET_MS
        });
        result.discovered = disc.enqueued;
        result.sources = disc.reports.map((r) => ({
          id: r.id,
          fetched: r.fetched,
          enqueued: r.enqueued,
          outOfScope: r.outOfScope,
          duplicates: r.duplicates,
          updates: r.updates,
          error: r.error
        }));
        for (const r of disc.reports) if (r.error) result.errors.push(`${r.name}: ${r.error}`);
      } catch (err) {
        result.errors.push(`Keşif: ${errMsg(err)}`);
      }
    }

    // 2) AI editör: bütçe kontrolü
    const budget = await getBudgetStatus('feed').catch(() => null);
    result.budget = budget
      ? { ok: budget.ok, reason: budget.reason, daySpentUsd: budget.daySpentUsd, monthSpentUsd: budget.monthSpentUsd }
      : { ok: false, reason: 'Bütçe durumu okunamadı', daySpentUsd: 0, monthSpentUsd: 0 };

    if (result.ai.enabled && result.budget.ok) {
      const pending = await prisma.feedEditorialQueue.findMany({
        where: autoDraftablePendingWhere(daysAgo(CANDIDATE_WINDOW_DAYS)),
        select: { id: true },
        orderBy: { createdAt: 'desc' },
        take: MAX_QUEUE_PROCESS
      });
      const sources = await loadNewsSources();
      const processStart = Date.now();
      for (const item of pending) {
        if (Date.now() - processStart > PROCESS_BUDGET_MS || overBudget()) break;
        try {
          const r = await processEditorialQueueItem(item.id, { sources });
          if (r.postId) result.processed += 1;
        } catch (err) {
          result.errors.push(`AI editör: ${errMsg(err)}`);
          if (err instanceof AiBudgetExceededError) break;
        }
      }
    }

    // 3) İncelemedeki taslaklarda tekrar eleme (silmeden: rejected + duplicateOfId)
    const reviewRows = await prisma.feedPost.findMany({
      where: { status: 'review', deletedAt: null, createdAt: { gte: daysAgo(CANDIDATE_WINDOW_DAYS) } },
      select: { id: true, title: true, content: true, artistName: true, coverImage: true, createdAt: true, aiMetadata: true, aiProvider: true },
      orderBy: { createdAt: 'desc' },
      take: 60
    });
    const candidates = reviewRows
      .filter((p) => p.title.trim() && p.content.trim())
      .map((p) => ({ ...p, date: p.createdAt }));
    const candDedupe = pickUniqueStories(candidates, published);
    const knownIds = new Set([...publishedRows.map((p) => p.id), ...reviewRows.map((p) => p.id)]);
    for (const dup of candDedupe.duplicates) {
      await prisma.feedPost.updateMany({
        where: { id: dup.item.id, status: 'review' },
        data: {
          status: 'rejected',
          reviewNotes: 'Otomatik: yayındaki veya incelemedeki bir haberle aynı olay',
          ...(knownIds.has(dup.duplicateOf) ? { duplicateOfId: dup.duplicateOf } : {})
        }
      });
    }
    result.duplicatesRejected = candDedupe.duplicates.length;
    if (candDedupe.duplicates.length) await bumpLedger('feed', { duplicates: candDedupe.duplicates.length });

    let aiDupes = new Set<string>();
    if (result.ai.enabled && result.budget?.ok && candDedupe.unique.length > 1) {
      aiDupes = await aiFindDuplicateIds(
        candDedupe.unique.slice(0, 30).map((c) => ({ id: c.id, title: c.title })),
        [...published].reverse()
      );
      if (aiDupes.size > 0) {
        await prisma.feedPost.updateMany({
          where: { id: { in: [...aiDupes] }, status: 'review' },
          data: { status: 'rejected', reviewNotes: 'Otomatik (AI editör): aynı olay' }
        });
        result.aiDuplicatesRejected = aiDupes.size;
      }
    }
    const remaining = candDedupe.unique.filter((p) => !aiDupes.has(p.id));
    result.awaitingReview = remaining.length;

    // 4) Yayın — yalnızca otomatik yayın açıkça açıksa (varsayılan kapalı)
    if (!autoPublish.enabled) return result;

    const publishedToday = await prisma.feedPost.count({
      where: { status: 'published', deletedAt: null, publishedAt: { gte: startOfIstanbulDay() } }
    });
    const remainingQuota = Math.max(quota - publishedToday, 0);
    for (const post of remaining) {
      if (result.published >= remainingQuota || overBudget()) break;
      const meta =
        post.aiMetadata && typeof post.aiMetadata === 'object' && !Array.isArray(post.aiMetadata)
          ? (post.aiMetadata as Record<string, unknown>)
          : {};
      const candidate = publishCandidateFromMeta(meta, Boolean(post.aiProvider));
      // Kapak hakkı dışındaki kapılar önce: uygun değilse görsel işi bile yapılmaz
      if (autoPublishBlockReason({ ...candidate, coverAllowed: true }, autoPublish)) continue;
      try {
        if (!(await ensureOwnDurableCover(post))) {
          result.skippedNoImage += 1;
          continue;
        }
        await publishFeedPost(post.id, { kind: 'automation' });
        result.published += 1;
        result.publishedTitles.push(post.title);
        await bumpLedger('feed', { published: 1 });
      } catch (err) {
        result.errors.push(`${post.title}: ${errMsg(err)}`);
      }
    }
    result.awaitingReview = Math.max(result.awaitingReview - result.published, 0);
    return result;
  } finally {
    result.errors = result.errors.slice(0, 20);
    await releaseFeedLease(lease);
  }
}
