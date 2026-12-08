/**
 * GÖREV 07.2 — Rapordaki 720 haberin güvenli şekilde editoryal incelemeye alınması.
 *
 * Güvenlik özellikleri:
 *  - Kapsam statik manifestten gelir (istemci ID listesi gönderemez).
 *  - dry_run hiçbir yazma yapmaz; apply, dry_run'ın döndürdüğü planHash ile eşleşmezse reddedilir
 *    (kesin küme + her haberin içerik parmak izi).
 *  - Satır bazında iyimser eşzamanlılık: güncelleme, okunan başlık/özet/içerik/kapak ve
 *    meta ile birebir eşleşmezse yazılmaz (eşzamanlı editör değişikliği ezilmez).
 *  - Sıralı küçük batch'ler + zaman bütçesi: bağlantı havuzu tüketilmez; yarıda kalan işlem
 *    aynı çağrı tekrarlanarak devam eder (idempotent: yapılanlar already_done sayılır).
 *  - Hiçbir haber silinmez; içerik, slug, tarih, sayaçlar, ilişkiler korunur. Önceki durum ve
 *    işlem geçmişi meta'ya yazılır (satır bazında denetim izi).
 */
import type { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { DatabaseWriteBlockedError, isDatabaseWriteBlocked } from '@/lib/runtime/deployment-env';
import { isMissingFeedCoverImage } from '@/lib/feed/constants';
import manifestJson from '@/lib/feed/recovery/manifest-2026-12-08.json';
import manifestCJson from '@/lib/feed/recovery/manifest-2026-12-06-c.json';
import {
  classifyRecoveryRow,
  computePlanHash,
  contentHash,
  missingChecks,
  type RecoveryChecks,
  type RecoveryDecision,
  type RecoveryManifest,
  type RecoveryManifestItem,
  type RecoveryRow
} from '@/lib/feed/recovery/plan';

export const RECOVERY_MANIFESTS: Record<string, RecoveryManifest> = {
  [(manifestJson as RecoveryManifest).reportId]: manifestJson as RecoveryManifest,
  // GÖREV 08.2 §11: Grup C ayrı rapor kimliği → ayrı planHash, ayrı onay.
  [(manifestCJson as RecoveryManifest).reportId]: manifestCJson as RecoveryManifest
};

/** Bir haber iki manifestte birden olamaz (aynı habere iki ayrı onay yolu açılmasın). */
export function findManifestOverlaps(manifests: RecoveryManifest[]): string[] {
  const seen = new Map<string, string>();
  const overlaps: string[] = [];
  for (const m of manifests) {
    for (const item of m.items) {
      const prev = seen.get(item.id);
      if (prev && prev !== m.reportId) overlaps.push(item.id);
      else seen.set(item.id, m.reportId);
    }
  }
  return overlaps;
}

const READ_CHUNK = 100;
const HISTORY_LIMIT = 30;

const rowSelect = {
  id: true,
  slug: true,
  title: true,
  summary: true,
  content: true,
  coverImage: true,
  status: true,
  publishedAt: true,
  deletedAt: true,
  aiMetadata: true
} as const;

function metaOf(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {};
}

export function getRecoveryManifest(reportId: string): RecoveryManifest {
  const m = RECOVERY_MANIFESTS[reportId];
  if (!m) throw new Error('Bilinmeyen rapor');
  if (m.items.length !== m.count || new Set(m.items.map((i) => i.id)).size !== m.count) {
    throw new Error('Manifest bütünlüğü bozuk (benzersiz ID sayısı uyuşmuyor)');
  }
  if (findManifestOverlaps(Object.values(RECOVERY_MANIFESTS)).length) {
    throw new Error('Manifestler çakışıyor (aynı haber birden çok raporda)');
  }
  return m;
}

async function loadRows(ids: string[]): Promise<Map<string, RecoveryRow>> {
  const out = new Map<string, RecoveryRow>();
  for (let i = 0; i < ids.length; i += READ_CHUNK) {
    const rows = await prisma.feedPost.findMany({ where: { id: { in: ids.slice(i, i + READ_CHUNK) } }, select: rowSelect });
    for (const r of rows) out.set(r.id, r);
  }
  return out;
}

export type RecoveryPlanEntry = {
  id: string;
  slug: string | null;
  title: string;
  group: string;
  class: string;
  decision: RecoveryDecision;
  reason: string;
  hash: string | null;
};

export type RecoveryPlan = {
  reportId: string;
  generatedAt: string;
  total: number;
  counts: Record<RecoveryDecision, number>;
  byGroup: Record<string, Partial<Record<RecoveryDecision, number>>>;
  byClass: Record<string, number>;
  group: string | null;
  planHash: string;
  entries: RecoveryPlanEntry[];
};

function scopeItems(manifest: RecoveryManifest, group?: string): RecoveryManifestItem[] {
  if (!group) return manifest.items;
  const items = manifest.items.filter((i) => i.group === group);
  if (!items.length) throw new Error('Bilinmeyen grup');
  return items;
}

/** Salt okunur: hiçbir yazma yapmaz. `group` verilirse yalnızca o grup (ör. A veya B) planlanır. */
export async function planEditorialRecovery(reportId: string, group?: string): Promise<RecoveryPlan> {
  const manifest = getRecoveryManifest(reportId);
  const items = scopeItems(manifest, group);
  await ensureDbConnection();
  const rows = await loadRows(items.map((i) => i.id));
  const counts: Record<RecoveryDecision, number> = {
    unpublish: 0,
    already_done: 0,
    separate_review: 0,
    editor_decided: 0,
    skip_status: 0,
    not_found: 0
  };
  const byGroup: RecoveryPlan['byGroup'] = {};
  const byClass: Record<string, number> = {};
  const entries: RecoveryPlanEntry[] = items.map((item) => {
    const row = rows.get(item.id);
    const { decision, reason } = classifyRecoveryRow(item, row, manifest);
    counts[decision] += 1;
    byGroup[item.group] = byGroup[item.group] ?? {};
    byGroup[item.group][decision] = (byGroup[item.group][decision] ?? 0) + 1;
    if (decision === 'unpublish') byClass[item.class] = (byClass[item.class] ?? 0) + 1;
    return {
      id: item.id,
      slug: row?.slug ?? null,
      title: item.title,
      group: item.group,
      class: item.class,
      decision,
      reason,
      hash: row ? contentHash(row) : null
    };
  });
  // Grup planHash'e dahil: A için alınan onay B'yi (veya tümünü) uygulayamaz.
  const planHash = computePlanHash(
    group ? `${manifest.reportId}#${group}` : manifest.reportId,
    entries.filter((e) => e.decision === 'unpublish').map((e) => ({ id: e.id, hash: e.hash ?? '' }))
  );
  return { reportId, group: group ?? null, generatedAt: new Date().toISOString(), total: entries.length, counts, byGroup, byClass, planHash, entries };
}

export type RecoveryApplyResult = {
  batchId: string;
  applied: number;
  conflicts: Array<{ id: string; reason: string }>;
  remaining: number;
  done: boolean;
  affectedSlugs: string[];
};

/**
 * Uygulama: yalnızca dry_run planHash'i ile birebir aynı küme. Zaman bütçesi dolarsa
 * `done=false` döner; aynı planHash ile tekrar çağrılır (önce yeni dry_run — kalanlar için
 * planHash değişir, çünkü yapılanlar artık already_done).
 */
export async function applyEditorialRecovery(input: {
  reportId: string;
  group?: string;
  planHash: string;
  actorUid: string;
  batchSize?: number;
  timeBudgetMs?: number;
  now?: () => number;
}): Promise<RecoveryApplyResult> {
  if (!input.actorUid) throw new Error('Admin kimliği gerekli');
  if (isDatabaseWriteBlocked()) throw new DatabaseWriteBlockedError('feedPost', 'recovery.apply');
  const plan = await planEditorialRecovery(input.reportId, input.group);
  if (plan.planHash !== input.planHash) {
    throw new Error('Plan değişti: önce yeni dry-run alın ve kesin küme ile tekrar onaylayın');
  }
  const manifest = getRecoveryManifest(input.reportId);
  const itemById = new Map(manifest.items.map((i) => [i.id, i]));
  const now = input.now ?? Date.now;
  const started = now();
  const budget = input.timeBudgetMs ?? 200_000;
  const batchSize = Math.min(Math.max(input.batchSize ?? 50, 1), 100);
  const batchId = `rec072-${new Date(started).toISOString()}`;
  const todo = plan.entries.filter((e) => e.decision === 'unpublish');
  const result: RecoveryApplyResult = { batchId, applied: 0, conflicts: [], remaining: todo.length, done: false, affectedSlugs: [] };

  for (let i = 0; i < todo.length; i += batchSize) {
    if (now() - started > budget) break;
    const chunk = todo.slice(i, i + batchSize);
    const rows = await loadRows(chunk.map((c) => c.id));
    for (const entry of chunk) {
      const row = rows.get(entry.id);
      const item = itemById.get(entry.id)!;
      result.remaining -= 1;
      if (!row || row.status !== 'published' || row.deletedAt || contentHash(row) !== entry.hash) {
        result.conflicts.push({ id: entry.id, reason: 'Dry-run sonrası değişmiş — ayrı incelemeye bırakıldı' });
        continue;
      }
      const m = metaOf(row.aiMetadata);
      const at = new Date().toISOString();
      const history = Array.isArray(m.editorialHistory) ? (m.editorialHistory as unknown[]).slice(-HISTORY_LIMIT + 1) : [];
      const nextMeta = {
        ...m,
        recovery: {
          reportId: manifest.reportId,
          batchId,
          at,
          by: input.actorUid,
          prevStatus: row.status,
          prevPublishedAt: row.publishedAt?.toISOString() ?? null,
          contentHash: entry.hash
        },
        editorialReview: {
          reportId: manifest.reportId,
          group: item.group,
          class: item.class,
          reasons: item.reasons,
          flags: item.flags,
          markedAt: at
        },
        editorialHistory: [
          ...history,
          { at, by: input.actorUid, action: 'recovery.unpublish', from: row.status, to: 'review', reportId: manifest.reportId, class: item.class }
        ]
      };
      // İyimser eşzamanlılık: okunan editoryal alanlar + meta birebir aynıysa yaz
      const updated = await prisma.feedPost.updateMany({
        where: {
          id: row.id,
          status: 'published',
          deletedAt: null,
          title: row.title,
          summary: row.summary,
          content: row.content,
          coverImage: row.coverImage,
          aiMetadata: { equals: row.aiMetadata as Prisma.InputJsonValue }
        },
        data: { status: 'review', editorialStage: 'review', isFeatured: false, aiMetadata: nextMeta as Prisma.InputJsonValue }
      });
      if (updated.count === 1) {
        result.applied += 1;
        result.affectedSlugs.push(row.slug);
      } else {
        result.conflicts.push({ id: entry.id, reason: 'Eşzamanlı değişiklik — yazılmadı (ayrı inceleme)' });
      }
    }
  }
  result.done = result.remaining === 0;
  console.info(
    JSON.stringify({ evt: 'feed.recovery.apply', batchId, reportId: manifest.reportId, group: input.group ?? null, actor: input.actorUid, applied: result.applied, conflicts: result.conflicts.length, remaining: result.remaining })
  );
  return result;
}

export type RecoveryDecisionInput = {
  decision: 'republish' | 'archive' | 'note';
  checks?: RecoveryChecks;
  note: string;
};

/**
 * Editör kararı (kontrol listesi). Yeniden yayın yalnızca tüm kontroller işaretli ve gerekçe
 * notu varken; eski slug ve ORİJİNAL yayın tarihiyle döner (dateModified güncellenir).
 * AI bu kararı veremez: yalnızca kimliği doğrulanmış admin.
 */
export async function decideRecoveredPost(postId: string, input: RecoveryDecisionInput, actorUid: string) {
  if (!actorUid) throw new Error('Admin kimliği gerekli');
  if (isDatabaseWriteBlocked()) throw new DatabaseWriteBlockedError('feedPost', 'recovery.decide');
  const note = input.note.trim();
  await ensureDbConnection();
  const row = await prisma.feedPost.findFirst({ where: { id: postId, deletedAt: null }, select: { ...rowSelect } });
  if (!row) throw new Error('Haber bulunamadı');
  const m = metaOf(row.aiMetadata);
  const review = metaOf(m.editorialReview);
  if (!review.reportId) throw new Error('Bu haber içerik incelemesi kapsamında değil');
  if (row.status !== 'review' && row.status !== 'archived') {
    throw new Error(`Karar yalnızca incelemedeki/arşivdeki haber için verilir (durum: ${row.status})`);
  }
  const at = new Date().toISOString();
  const history = Array.isArray(m.editorialHistory) ? (m.editorialHistory as unknown[]).slice(-HISTORY_LIMIT + 1) : [];
  const recovery = metaOf(m.recovery);
  let data: Prisma.FeedPostUpdateManyMutationInput;

  if (input.decision === 'republish') {
    const missing = missingChecks(input.checks);
    if (missing.length) throw new Error(`Kontrol listesi eksik: ${missing.join(', ')}`);
    if (note.length < 15) throw new Error('Yeniden yayın için doğrulama notu gerekli (en az 15 karakter: hangi kaynakla doğrulandı)');
    if (isMissingFeedCoverImage(row.coverImage)) throw new Error('Kapak görseli olmadan yayınlanamaz');
    const prevPublished = typeof recovery.prevPublishedAt === 'string' ? new Date(recovery.prevPublishedAt) : null;
    data = {
      status: 'published',
      editorialStage: 'publish',
      publishedAt: prevPublished && !Number.isNaN(prevPublished.getTime()) ? prevPublished : new Date(),
      aiMetadata: {
        ...m,
        approvedBy: actorUid,
        approvedAt: at,
        approvalNote: note.slice(0, 500),
        editorialReview: { ...review, decision: 'republish', verification: { by: actorUid, at, checks: input.checks, note: note.slice(0, 1000) } },
        editorialHistory: [...history, { at, by: actorUid, action: 'recovery.republish', from: row.status, to: 'published', note: note.slice(0, 300) }]
      } as Prisma.InputJsonValue
    };
  } else if (input.decision === 'archive') {
    if (note.length < 5) throw new Error('Arşivleme gerekçesi gerekli');
    data = {
      status: 'archived',
      reviewNotes: note.slice(0, 1000),
      aiMetadata: {
        ...m,
        editorialReview: { ...review, decision: 'archive', decidedBy: actorUid, decidedAt: at },
        editorialHistory: [...history, { at, by: actorUid, action: 'recovery.archive', from: row.status, to: 'archived', note: note.slice(0, 300) }]
      } as Prisma.InputJsonValue
    };
  } else {
    if (note.length < 3) throw new Error('Not boş olamaz');
    data = {
      aiMetadata: {
        ...m,
        editorialHistory: [...history, { at, by: actorUid, action: 'recovery.note', note: note.slice(0, 300) }]
      } as Prisma.InputJsonValue
    };
  }
  const updated = await prisma.feedPost.updateMany({
    where: { id: row.id, status: row.status, aiMetadata: { equals: row.aiMetadata as Prisma.InputJsonValue } },
    data
  });
  if (updated.count !== 1) throw new Error('Haber bu sırada değişti; sayfayı yenileyip tekrar deneyin');
  return { slug: row.slug, status: (data.status as string | undefined) ?? row.status };
}

/** Gerçek sayılar: inceleme sınıfı bazında (sahte dashboard verisi yok). */
export async function getRecoveryStats(reportId: string) {
  await ensureDbConnection();
  const base = { deletedAt: null, aiMetadata: { path: ['editorialReview', 'reportId'], equals: reportId } } satisfies Prisma.FeedPostWhereInput;
  const manifest = getRecoveryManifest(reportId);
  const classes = [...new Set(manifest.items.map((i) => i.class))];
  const [inReview, republished, archived, ...perClass] = await Promise.all([
    prisma.feedPost.count({ where: { ...base, status: 'review' } }),
    prisma.feedPost.count({ where: { ...base, status: 'published' } }),
    prisma.feedPost.count({ where: { ...base, status: 'archived' } }),
    ...classes.map((c) =>
      prisma.feedPost.count({ where: { AND: [base, { status: 'review' }, { aiMetadata: { path: ['editorialReview', 'class'], equals: c } }] } })
    )
  ]);
  return {
    reportId,
    manifestCount: manifest.count,
    inReview,
    republished,
    archived,
    pendingByClass: Object.fromEntries(classes.map((c, i) => [c, perClass[i]]))
  };
}
