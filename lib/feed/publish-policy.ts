/**
 * Feed yayın politikası (GÖREV 07).
 *
 * GÖREV 07.1: AI DRAFT → EDITORIAL REVIEW → APPROVED → PUBLISHED. AI içeriği
 * hiçbir kaynak sınıfında otomasyonla yayınlanamaz; otomatik yol yalnızca AI
 * içermeyen (BiletFeed'in kendi) kayıtlar için ve opt-in ile vardır.
 *
 * Kural: Editoryal onay atlanamaz. AI taslakları `review` durumunda bekler;
 * yayın ancak:
 *  (a) yetkili bir admin "Onayla ve yayınla" dediğinde (onay = admin kimliği kaydı), ya da
 *  (b) otomatik yayın AÇIKÇA açılmışsa (FEED_DAILY_AUTOPUBLISH=on), production
 *      ortamındaysa ve haber tüm otomatik kapılardan geçiyorsa
 * gerçekleşir. Varsayılan: otomatik yayın KAPALI.
 */
import { getDeploymentEnv } from '@/lib/runtime/deployment-env';
import { canAutoPublish, type NewsLicense, type NewsRights } from '@/lib/feed/news-sources';

type Env = Record<string, string | undefined>;

export type AutoPublishPolicy = { enabled: boolean; reason: string };

export function resolveAutoPublishPolicy(env: Env = process.env): AutoPublishPolicy {
  const deployment = getDeploymentEnv(env);
  if (deployment !== 'production') {
    return { enabled: false, reason: `${deployment} ortamında otomatik yayın her zaman kapalı` };
  }
  if (env.FEED_DAILY_AUTOPUBLISH?.trim().toLowerCase() !== 'on') {
    return { enabled: false, reason: 'Otomatik yayın kapalı (varsayılan; FEED_DAILY_AUTOPUBLISH=on ile açılır)' };
  }
  return { enabled: true, reason: 'Otomatik yayın açık (opt-in)' };
}

export type PublishActor =
  | { kind: 'admin'; uid: string; note?: string }
  | { kind: 'automation' };

export type AutoPublishCandidate = {
  license: NewsLicense;
  factCheckOk: boolean;
  coverAllowed: boolean;
  isAiGenerated: boolean;
  /** Kaynağın açık hak matrisi (yoksa sınıf varsayılanı — owned dışında tüm haklar kapalı). */
  rights?: Partial<NewsRights> | null;
};

/** Otomasyonun tek bir haberi yayınlayıp yayınlayamayacağı (opt-in açıkken bile). */
export function autoPublishBlockReason(candidate: AutoPublishCandidate, policy: AutoPublishPolicy): string | null {
  if (!policy.enabled) return policy.reason;
  // GÖREV 07.1: AI tek başına haber yayınlayamaz — kaynak sınıfından (owned/licensed dahil) bağımsız.
  if (candidate.isAiGenerated) return 'AI tarafından üretilen içerik editör onayı olmadan yayınlanamaz';
  if (!canAutoPublish({ license: candidate.license, rights: candidate.rights })) return `Kaynak sınıfı (${candidate.license}) otomatik yayına uygun değil — editör onayı gerekir`;
  if (!candidate.factCheckOk) return 'Olgu/telif kontrolü uyarısı var — editör onayı gerekir';
  if (!candidate.coverAllowed) return 'Kapak görselinin kullanım hakkı doğrulanmadı';
  return null;
}

/**
 * publishFeedPost için kapı. Admin yayını her zaman onaydır (kimlik kaydedilir);
 * otomasyon yalnızca yukarıdaki kapıdan geçerse yayınlar.
 */
export function assertPublishAllowed(
  actor: PublishActor,
  candidate: AutoPublishCandidate,
  env: Env = process.env
): void {
  if (actor.kind === 'admin') {
    if (!actor.uid) throw new Error('Yayın için onaylayan admin kimliği gerekli');
    return;
  }
  const reason = autoPublishBlockReason(candidate, resolveAutoPublishPolicy(env));
  if (reason) throw new Error(`Otomatik yayın engellendi: ${reason}`);
}

/**
 * Lifecycle görünümü (mevcut enum'lar üzerine eşleme; yeni enum/migration yok):
 * DISCOVERED → VALIDATED → DEDUPLICATED → AI_DRAFT → EDITORIAL_REVIEW → APPROVED → PUBLISHED → UPDATED/ARCHIVED
 */
export type FeedLifecycle =
  | 'DISCOVERED'
  | 'VALIDATED'
  | 'DEDUPLICATED'
  | 'AI_DRAFT'
  | 'EDITORIAL_REVIEW'
  | 'APPROVED'
  | 'PUBLISHED'
  | 'UPDATED'
  | 'ARCHIVED'
  | 'REJECTED';

export function deriveLifecycle(input: {
  queue?: { status: string; stage: string } | null;
  post?: {
    status: string;
    publishedAt?: Date | string | null;
    approvedAt?: string | null;
    lastUpdateAt?: string | null;
  } | null;
}): FeedLifecycle {
  const post = input.post;
  if (post) {
    if (post.status === 'archived') return 'ARCHIVED';
    if (post.status === 'rejected') return 'REJECTED';
    if (post.status === 'published') return post.lastUpdateAt ? 'UPDATED' : 'PUBLISHED';
    if (post.status === 'scheduled') return 'APPROVED';
    if (post.status === 'review') return post.approvedAt ? 'APPROVED' : 'EDITORIAL_REVIEW';
    return 'AI_DRAFT';
  }
  const q = input.queue;
  if (!q) return 'DISCOVERED';
  if (q.status === 'rejected' || q.status === 'duplicate') return 'REJECTED';
  if (q.stage === 'rewrite' || q.stage === 'seo') return 'AI_DRAFT';
  if (q.stage === 'duplicate_check' && q.status === 'processing') return 'DEDUPLICATED';
  if (q.stage === 'analysis') return 'VALIDATED';
  return 'DISCOVERED';
}
