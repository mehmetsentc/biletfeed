/**
 * GÖREV 07.2 — Editoryal kurtarma (720 haber) için SAF karar mantığı.
 *
 * Kapsam KESİNDİR: yalnızca rapordaki manifest ID'leri işlenir; manifest dışındaki
 * hiçbir habere dokunulmaz. Her satır için karar:
 *  - unpublish        → yayından kaldırılıp editoryal incelemeye (status=review) alınır
 *  - already_done     → aynı rapor kapsamında zaten incelemeye alınmış (idempotent)
 *  - separate_review  → rapordan sonra editör müdahalesi izi var → OTOMATİK DEĞİŞTİRİLMEZ
 *  - editor_decided   → editör kontrol listesiyle karar vermiş (yeniden yayın/arşiv) → dokunulmaz
 *  - skip_status      → yayında değil / silinmiş (zaten herkese açık değil)
 *  - not_found        → kayıt yok
 *
 * Hiçbir karar içerik değiştirmez veya silmez; yalnızca görünürlük (status) değişir ve
 * önceki durum meta'da saklanır.
 */
import { createHash } from 'node:crypto';

export type RecoveryManifestItem = {
  id: string;
  publishedAt: string;
  group: string;
  class: string;
  reasons: string[];
  flags: string[];
  /** Boş olabilir (Grup C manifestinde başlık yok): o zaman başlık karşılaştırması atlanır. */
  title: string;
};

export type RecoveryManifest = {
  reportId: string;
  /** Rapor verisinin toplandığı en erken an (bundan sonraki editör izleri "ayrı inceleme"). */
  generatedAt: string;
  count: number;
  items: RecoveryManifestItem[];
};

export type RecoveryRow = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  content: string;
  coverImage: string;
  status: string;
  publishedAt: Date | null;
  deletedAt: Date | null;
  aiMetadata: unknown;
};

export type RecoveryDecision =
  | 'unpublish'
  | 'already_done'
  | 'separate_review'
  | 'editor_decided'
  | 'skip_status'
  | 'not_found';

export {
  RECOVERY_CONFIRM_PHRASE,
  RECOVERY_CHECKS,
  RECOVERY_CHECK_LABELS,
  type RecoveryCheck
} from '@/lib/feed/recovery/constants';
import { RECOVERY_CHECKS, type RecoveryCheck } from '@/lib/feed/recovery/constants';

/** İnceleme sınıfları (rapordaki `sinif`). */
export const RECOVERY_CLASSES = [
  'FACTUAL_RISK',
  'RIGHTS_UNVERIFIED',
  'NEEDS_REVIEW',
  'ARCHIVE_RECOMMENDED',
  'OUTDATED',
  /** Grup C: içerik değerlendirilmedi; yalnızca aynı denetimsiz toplu işlemden geliyor (yanlış ilan edilmez). */
  'UNREVIEWED_BULK'
] as const;

function meta(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function contentHash(row: Pick<RecoveryRow, 'title' | 'summary' | 'content' | 'coverImage'>): string {
  return createHash('sha256')
    .update([row.title, row.summary, row.content, row.coverImage].join('\u0000'))
    .digest('hex')
    .slice(0, 24);
}

/** Rapordan sonra editörün habere müdahale ettiğine dair sunucu tarafı izler. */
export function editorTraceAfter(m: Record<string, unknown>, cutoffMs: number): string | null {
  if (typeof m.approvedBy === 'string' && m.approvedBy) return 'Editör onayı var (approvedBy)';
  for (const key of ['lastUpdateAt', 'lastEditedAt', 'approvalRevokedAt', 'rejectedAt'] as const) {
    const v = m[key];
    if (typeof v === 'string' && Date.parse(v) >= cutoffMs) return `Rapordan sonra editör işlemi (${key})`;
  }
  if (m.coverSource === 'admin' && typeof m.coverSetBy === 'string' && m.coverSetBy) {
    return 'Kapak editör tarafından değiştirilmiş';
  }
  return null;
}

export function classifyRecoveryRow(
  item: RecoveryManifestItem,
  row: RecoveryRow | undefined,
  manifest: Pick<RecoveryManifest, 'reportId' | 'generatedAt'>
): { decision: RecoveryDecision; reason: string } {
  if (!row) return { decision: 'not_found', reason: 'Kayıt bulunamadı' };
  const m = meta(row.aiMetadata);
  const recovery = meta(m.recovery);
  const review = meta(m.editorialReview);
  if (recovery.reportId === manifest.reportId) {
    if (meta(review.verification).by || review.decision === 'archive') {
      return { decision: 'editor_decided', reason: 'Editör kontrol listesiyle karar vermiş' };
    }
    if (row.status === 'review') return { decision: 'already_done', reason: 'Zaten incelemede (bu rapor)' };
    return { decision: 'separate_review', reason: `İncelemeye alınmış ama durumu değişmiş (${row.status})` };
  }
  if (row.deletedAt) return { decision: 'skip_status', reason: 'Silinmiş (herkese açık değil)' };
  if (row.status !== 'published') {
    return { decision: 'skip_status', reason: `Yayında değil (${row.status})` };
  }
  const expected = Date.parse(item.publishedAt);
  if (!row.publishedAt || row.publishedAt.getTime() !== expected) {
    return { decision: 'separate_review', reason: 'Yayın tarihi rapordan farklı (yeniden yayınlanmış olabilir)' };
  }
  if (item.title && row.title !== item.title) {
    return { decision: 'separate_review', reason: 'Başlık rapordan sonra değiştirilmiş' };
  }
  const trace = editorTraceAfter(m, Date.parse(manifest.generatedAt));
  if (trace) return { decision: 'separate_review', reason: trace };
  return { decision: 'unpublish', reason: 'Raporlanan risk sınıfı — editoryal incelemeye alınacak' };
}

/** Uygulanacak kesin küme + içerik parmak izleri → onay için plan özeti. */
export function computePlanHash(reportId: string, entries: Array<{ id: string; hash: string }>): string {
  const body = [...entries]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((e) => `${e.id}:${e.hash}`)
    .join('\n');
  return createHash('sha256').update(`${reportId}\n${body}`).digest('hex');
}

/**
 * 07.2 incelemesindeki (karar verilmemiş) haber, kontrol listesi olmadan HİÇBİR
 * yoldan (PATCH yayın, publishFeedPost, zamanla) yayına alınamaz.
 */
export function assertNotUnderRecoveryReview(aiMetadata: unknown): void {
  const review = meta(meta(aiMetadata).editorialReview);
  if (review.reportId && !meta(review.verification).by) {
    throw new Error(
      'Bu haber içerik incelemesinde (GÖREV 07.2): yayın için "İnceleme kararı" ile kontrol listesini tamamlayın'
    );
  }
}

export type RecoveryChecks = Partial<Record<RecoveryCheck, boolean>>;

export function missingChecks(checks: RecoveryChecks | undefined): RecoveryCheck[] {
  return RECOVERY_CHECKS.filter((k) => checks?.[k] !== true);
}
