/**
 * FeedPost.aiMetadata içindeki GÖREV 07 alanları (şema değişikliği yok).
 *
 *  sourceId, sourceLicense       kaynak kaydı ve izin sınıfı
 *  factCheck {ok, issues}        olgu/telif kontrolü sonucu
 *  coverRights                   'own' | 'branded' | 'licensed_source' | 'unverified'
 *  relation                      { kind: 'new'|'update', of? }
 *  matchedArtistIds, matchedEventId, entityMatch   sanatçı/etkinlik eşleşmesi
 *  cost {inputTokens, outputTokens, costMicroUsd}
 *  approvedBy/approvedAt, rejectedBy/rejectedAt, lastUpdateAt, autoPublishedAt
 */
import { NEWS_LICENSES, type NewsLicense } from '@/lib/feed/news-sources';
import type { AutoPublishCandidate } from '@/lib/feed/publish-policy';

export type CoverRights = 'own' | 'branded' | 'licensed_source' | 'editor_asserted' | 'unverified';

export function readLicense(meta: Record<string, unknown>, isAiGenerated: boolean): NewsLicense {
  const v = meta.sourceLicense;
  if (typeof v === 'string' && (NEWS_LICENSES as readonly string[]).includes(v)) return v as NewsLicense;
  // Eski (GÖREV 07 öncesi) AI kayıtlarının izni bilinmez; elle yazılanlar BiletFeed içeriğidir
  return isAiGenerated ? 'unverified' : 'owned';
}

export function readCoverRights(meta: Record<string, unknown>): CoverRights {
  const v = meta.coverRights;
  if (v === 'own' || v === 'branded' || v === 'licensed_source' || v === 'editor_asserted') return v;
  if (meta.coverSource === 'branded') return 'branded';
  return 'unverified';
}

export function readFactCheckOk(meta: Record<string, unknown>): boolean {
  const fc = meta.factCheck;
  if (fc && typeof fc === 'object' && 'ok' in fc) return (fc as { ok: unknown }).ok === true;
  return false;
}

export function publishCandidateFromMeta(meta: Record<string, unknown>, isAiGenerated: boolean): AutoPublishCandidate {
  const coverRights = readCoverRights(meta);
  return {
    license: readLicense(meta, isAiGenerated),
    factCheckOk: isAiGenerated ? readFactCheckOk(meta) : true,
    coverAllowed: coverRights !== 'unverified',
    isAiGenerated,
    rights:
      meta.sourceRights && typeof meta.sourceRights === 'object' && !Array.isArray(meta.sourceRights)
        ? (meta.sourceRights as AutoPublishCandidate['rights'])
        : null
  };
}

/**
 * Onay parmak izi (GÖREV 07.1): onay anındaki önemli alanların özeti.
 * Başlık, özet, metin, kaynaklar, görsel, video/medya, etkinlik bağlantısı,
 * kategori ve tür değişirse parmak izi değişir → önceki onay geçersizdir.
 */
export type ApprovalFields = {
  title: string;
  headline?: string | null;
  summary?: string | null;
  content: string;
  coverImage?: string | null;
  contentType?: string | null;
  feedCategoryId?: string | null;
  eventId?: string | null;
  sourceUrl?: string | null;
  sourceName?: string | null;
  media?: Array<{ type?: string | null; url?: string | null }>;
};

export function approvalFingerprint(f: ApprovalFields): string {
  const norm = (v: unknown) => (typeof v === 'string' ? v.trim() : v ?? null);
  const payload = JSON.stringify([
    norm(f.title),
    norm(f.headline),
    norm(f.summary),
    norm(f.content),
    norm(f.coverImage),
    norm(f.contentType),
    norm(f.feedCategoryId),
    norm(f.eventId),
    norm(f.sourceUrl),
    norm(f.sourceName),
    (f.media ?? []).map((m) => [norm(m.type), norm(m.url)])
  ]);
  // İki bağımsız 32 bit FNV-1a (kriptografik değil; amaç değişiklik tespiti)
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ payload.length;
  for (let i = 0; i < payload.length; i += 1) {
    const c = payload.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ ((c * 31 + i) & 0xffff), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** Onay/yayın alanları yalnızca sunucu tarafından yazılır; istemciden gelen değerler atılır. */
export const SERVER_ONLY_META_KEYS = [
  'approvedBy',
  'approvedAt',
  'approvalNote',
  'approvalFingerprint',
  'scheduledFor',
  'scheduledBy',
  'autoPublishedAt',
  'rejectedBy',
  'rejectedAt',
  'approvalRevokedAt',
  'approvalRevokedReason',
  'sourceLicense',
  'sourceRights',
  'coverRights',
  'coverSource',
  'factCheck',
  'lastUpdateAt',
  'lastUpdateBy',
  // GÖREV 07.2 — editoryal kurtarma ve denetim izi (yalnızca sunucu yazar)
  'lastEditedAt',
  'lastEditedBy',
  'editorialReview',
  'editorialHistory',
  'recovery'
] as const;

export function mergeClientMeta(
  existing: Record<string, unknown>,
  client: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!client) return existing;
  const out: Record<string, unknown> = { ...existing };
  for (const [k, v] of Object.entries(client)) {
    if ((SERVER_ONLY_META_KEYS as readonly string[]).includes(k)) continue;
    out[k] = v;
  }
  return out;
}
