import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { isMissingFeedCoverImage } from '@/lib/feed/constants';
import { generateBrandedCoverForPost, publishFeedPost } from '@/lib/services/feed';
import { isAlreadyNormalized } from '@/lib/images/normalize-remote-image';
import { processEditorialQueueItem } from '@/lib/services/feed-editorial';
import { resolveAutoPublishPolicy } from '@/lib/feed/publish-policy';

export const AUTO_PUBLISH_DEFAULT_DAYS = 30;
const MAX_QUEUE_PER_CALL = 10;
/** Tek istekte AI işlemine ayrılan süre (fonksiyon zaman aşımından önce dur) */
const QUEUE_TIME_BUDGET_MS = 200_000;
/** Yayındaki harici kapakları onarmak için çağrı başına üst sınır */
const MAX_COVER_REPAIRS_PER_CALL = 12;
const TOTAL_TIME_BUDGET_MS = 250_000;

/** Kapak kendi depolamamızda mı (Firebase/GCS) ya da site içi yol mu? */
function isDurableCover(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return true;
  return isAlreadyNormalized(trimmed);
}

/**
 * Harici kapakları kalıcı hale getir. GÖREV 07: üçüncü taraf görseli
 * kullanım hakkı doğrulanmadan kendi depomuza KOPYALANMAZ; bunun yerine
 * BiletFeed marka kapağı (kendi üretimimiz) kullanılır.
 */
async function ensureDurableCover(post: { id: string; coverImage: string }): Promise<boolean> {
  if (isMissingFeedCoverImage(post.coverImage)) return false;
  if (isDurableCover(post.coverImage)) return true;
  const branded = await generateBrandedCoverForPost(post.id, { force: true }).catch(() => null);
  return Boolean(branded?.ok);
}

export type AutoPublishResult = {
  /** Bu çağrıda AI ile taslağa çevrilen kuyruk öğeleri */
  processed: number;
  /** Bu çağrıda yayınlanan haberler */
  published: number;
  /** Kapağı olmadığı için yayınlanmayan incelemedeki haberler (pencere içinde) */
  skippedNoCover: number;
  /** Pencere içinde hâlâ bekleyen kuyruk öğeleri */
  remainingQueue: number;
  /** Bu çağrıda kalıcı hale getirilen (aynalanan / marka) yayındaki kapaklar */
  coversRepaired: number;
  /** Pencere içinde harici kapakla yayında kalan haberler */
  remainingExternalCovers: number;
  /** Otomatik yayın politikası kapalıysa nedeni (yayın adımı atlanır) */
  autoPublishBlocked?: string;
  errors: string[];
};

/**
 * Son N günün AI haberlerini otomatik oluşturup yayınla:
 * 1) Penceredeki bekleyen kuyruk öğelerini AI ile taslağa çevir (review)
 * 2) Penceredeki, kapağı olan `review` taslaklarını yayınla
 *
 * Kapaksız içerik asla yayınlanmaz (publishFeedPost kapak kapısı).
 * İstemci `remainingQueue` 0 olana kadar tekrar çağırır.
 */
export async function autoPublishRecentFeed(
  options: { days?: number; queueLimit?: number } = {}
): Promise<AutoPublishResult> {
  await ensureDbConnection();
  const days = Math.min(Math.max(options.days ?? AUTO_PUBLISH_DEFAULT_DAYS, 1), 90);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const queueLimit = Math.min(Math.max(options.queueLimit ?? MAX_QUEUE_PER_CALL, 0), MAX_QUEUE_PER_CALL);
  const errors: string[] = [];
  const startedAt = Date.now();

  // 1) Kuyruk → AI taslak
  let processed = 0;
  if (queueLimit > 0) {
    const pending = await prisma.feedEditorialQueue.findMany({
      where: { status: 'pending', createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: queueLimit,
      select: { id: true }
    });
    const started = Date.now();
    for (const item of pending) {
      if (Date.now() - started > QUEUE_TIME_BUDGET_MS) break;
      try {
        await processEditorialQueueItem(item.id);
        processed += 1;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }

  // 2) Kapaklı review taslaklarını yayınla — yalnızca otomatik yayın açıkça açıksa.
  //    Varsayılan: kapalı; taslaklar editör onayını bekler.
  const policy = resolveAutoPublishPolicy();
  const autoPublishBlocked = policy.enabled ? undefined : policy.reason;
  const reviewPosts = !policy.enabled ? [] : await prisma.feedPost.findMany({
    where: { status: 'review', deletedAt: null, createdAt: { gte: since } },
    select: { id: true, coverImage: true, title: true, content: true },
    orderBy: { createdAt: 'asc' }
  });

  let published = 0;
  let skippedNoCover = 0;
  for (const post of reviewPosts) {
    if (isMissingFeedCoverImage(post.coverImage)) {
      skippedNoCover += 1;
      continue;
    }
    if (!post.title.trim() || !post.content.trim()) continue;
    if (Date.now() - startedAt > TOTAL_TIME_BUDGET_MS) break;
    try {
      if (!(await ensureDurableCover(post))) {
        skippedNoCover += 1;
        continue;
      }
      await publishFeedPost(post.id, { kind: 'automation' });
      published += 1;
    } catch (err) {
      errors.push(`${post.title}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 3) Pencere içinde yayında olup kapağı harici kalanları onar
  const externalCoverWhere = {
    status: 'published' as const,
    deletedAt: null,
    createdAt: { gte: since },
    coverImage: { startsWith: 'http' },
    NOT: [
      { coverImage: { contains: 'firebasestorage.googleapis.com' } },
      { coverImage: { contains: 'storage.googleapis.com' } }
    ]
  };
  let coversRepaired = 0;
  let repairFailures = 0;
  const external = await prisma.feedPost.findMany({
    where: externalCoverWhere,
    select: { id: true, title: true, coverImage: true },
    orderBy: { createdAt: 'desc' },
    take: MAX_COVER_REPAIRS_PER_CALL
  });
  for (const post of external) {
    if (Date.now() - startedAt > TOTAL_TIME_BUDGET_MS) break;
    try {
      if (await ensureDurableCover(post)) coversRepaired += 1;
      else repairFailures += 1;
    } catch (err) {
      repairFailures += 1;
      errors.push(`${post.title}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const [remainingQueue, externalLeft] = await Promise.all([
    prisma.feedEditorialQueue.count({ where: { status: 'pending', createdAt: { gte: since } } }),
    prisma.feedPost.count({ where: externalCoverWhere })
  ]);
  // Onarılamayanlar tekrar denenmesin diye istemciye "kalan" olarak bildirilmez
  const remainingExternalCovers = repairFailures > 0 && coversRepaired === 0 ? 0 : externalLeft;

  return {
    processed,
    published,
    skippedNoCover,
    remainingQueue,
    coversRepaired,
    remainingExternalCovers,
    ...(autoPublishBlocked ? { autoPublishBlocked } : {}),
    errors: errors.slice(0, 20)
  };
}
