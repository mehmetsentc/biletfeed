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

export type CoverRights = 'own' | 'branded' | 'licensed_source' | 'unverified';

export function readLicense(meta: Record<string, unknown>, isAiGenerated: boolean): NewsLicense {
  const v = meta.sourceLicense;
  if (typeof v === 'string' && (NEWS_LICENSES as readonly string[]).includes(v)) return v as NewsLicense;
  // Eski (GÖREV 07 öncesi) AI kayıtlarının izni bilinmez; elle yazılanlar BiletFeed içeriğidir
  return isAiGenerated ? 'unverified' : 'owned';
}

export function readCoverRights(meta: Record<string, unknown>): CoverRights {
  const v = meta.coverRights;
  if (v === 'own' || v === 'branded' || v === 'licensed_source') return v;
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
    isAiGenerated
  };
}
