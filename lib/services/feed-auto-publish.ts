import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { isMissingFeedCoverImage } from '@/lib/feed/constants';
import { publishFeedPost } from '@/lib/services/feed';
import { processEditorialQueueItem } from '@/lib/services/feed-editorial';

export const AUTO_PUBLISH_DEFAULT_DAYS = 30;
const MAX_QUEUE_PER_CALL = 10;
/** Tek istekte AI işlemine ayrılan süre (fonksiyon zaman aşımından önce dur) */
const QUEUE_TIME_BUDGET_MS = 200_000;

export type AutoPublishResult = {
  /** Bu çağrıda AI ile taslağa çevrilen kuyruk öğeleri */
  processed: number;
  /** Bu çağrıda yayınlanan haberler */
  published: number;
  /** Kapağı olmadığı için yayınlanmayan incelemedeki haberler (pencere içinde) */
  skippedNoCover: number;
  /** Pencere içinde hâlâ bekleyen kuyruk öğeleri */
  remainingQueue: number;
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

  // 2) Kapaklı review taslaklarını yayınla
  const reviewPosts = await prisma.feedPost.findMany({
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
    try {
      await publishFeedPost(post.id);
      published += 1;
    } catch (err) {
      errors.push(`${post.title}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const remainingQueue = await prisma.feedEditorialQueue.count({
    where: { status: 'pending', createdAt: { gte: since } }
  });

  return { processed, published, skippedNoCover, remainingQueue, errors: errors.slice(0, 20) };
}
