import type { ExternalPlatform } from '@prisma/client';

/**
 * Harici etkinlik güncelliği — v2 (GÖREV 06.2).
 *
 * Kaynakta artık görünmeyen etkinlikler yayında kalmamalı; ama eksik bir
 * tarama yüzünden geçerli etkinliği yayından kaldırmak felakettir. Kurallar:
 *
 * 1. Platform yalnızca bu çalıştırmada TAM taranmışsa değerlendirilir:
 *    sonuç `success`, tüm liste sayfaları işlendi, kesilme yok, zaman aşımı /
 *    hız sınırı yok (yapılandırılmış sağlık; metin hata sayısına bakılmaz).
 * 2. Hacim düşüşü: çekilen kayıt, önceki sağlıklı taramaların medyanının
 *    `minVolumeRatio`'sundan azsa işlem yapılmaz.
 * 3. Etkinlik bu taramada görülmedi + `graceDays` gündür görülmedi + son
 *    görülmeden bu yana en az `minHealthyMisses` TAM tarama geçti → aday.
 * 4. Başka bir kaynakta yakın zamanda görüldüyse (çok kaynaklı) aday değildir.
 * 5. Aday oranı `maxUnpublishRatio`'yu (yüksek hacimli kaynak) veya
 *    `lowVolumeMaxStale` adedini (düşük hacimli kaynak) aşarsa işlem yapılmaz.
 * 6. Sonuç: her aday admin incelemesine yazılır; yalnızca `apply` modunda
 *    `status: draft` yapılır. ASLA silme / iptal yok. Saf fonksiyon.
 */

export interface FreshnessCandidate {
  id: string;
  externalPlatform: ExternalPlatform | null;
  externalEventId?: string | null;
  lastScrapedAt: Date | null;
  startDate: Date;
  /** Bitiş (yoksa başlangıç). Devam eden uzun etkinlikler de güncellik denetimine girer. */
  endDate?: Date | null;
  /** Diğer kaynaklarda (event_external_sources) en son görülme */
  otherSourceLastSeenAt?: Date | null;
}

export interface PlatformScanHealth {
  outcome: 'success' | 'partial' | 'failed' | 'skipped' | 'timeout' | 'blocked';
  complete: boolean;
  fetched: number;
  rateLimited?: boolean;
  timedOut?: boolean;
  /** Bu taramada kaynakta görülen dış kimlikler */
  seenExternalIds?: readonly string[];
}

export interface PlatformHistory {
  /** Önceki TAM taramaların bitiş zamanları (bu çalıştırma hariç) */
  healthyRunTimes: Date[];
  /** Önceki TAM taramalarda çekilen kayıt sayıları */
  healthyRunFetched: number[];
}

export interface FreshnessOptions {
  now?: Date;
  graceDays?: number;
  minHealthyMisses?: number;
  maxUnpublishRatio?: number;
  minVolumeRatio?: number;
  lowVolumeThreshold?: number;
  lowVolumeMaxStale?: number;
}

export type FreshnessAction =
  | 'apply'
  | 'skipped_unhealthy'
  | 'skipped_incomplete'
  | 'skipped_volume_drop'
  | 'skipped_ratio'
  | 'skipped_low_volume_cap';

export interface FreshnessPlatformPlan {
  published: number;
  candidates: number;
  keptMultiSource: number;
  waitingMoreScans: number;
  action: FreshnessAction;
  lowVolume: boolean;
  baselineFetched: number | null;
}

export interface FreshnessPlan {
  /** İncelemeye yazılacak ve (apply modunda) taslağa alınacak kayıtlar */
  staleIds: string[];
  platforms: Record<string, FreshnessPlatformPlan>;
  warnings: string[];
}

export const FRESHNESS_DEFAULTS = {
  graceDays: 3,
  minHealthyMisses: 2,
  maxUnpublishRatio: 0.3,
  minVolumeRatio: 0.5,
  lowVolumeThreshold: 10,
  lowVolumeMaxStale: 2
} as const;

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function isScanTrustworthy(h: PlatformScanHealth | undefined): boolean {
  return !!h && h.outcome === 'success' && h.complete && !h.rateLimited && !h.timedOut;
}

export function planStaleExternalEvents(
  published: FreshnessCandidate[],
  scan: Record<string, PlatformScanHealth>,
  history: Record<string, PlatformHistory>,
  options: FreshnessOptions = {}
): FreshnessPlan {
  const o = { ...FRESHNESS_DEFAULTS, ...options };
  const now = options.now ?? new Date();
  const cutoff = now.getTime() - o.graceDays * 86400_000;

  const byPlatform = new Map<string, FreshnessCandidate[]>();
  for (const e of published) {
    if (!e.externalPlatform) continue;
    // Bitmiş etkinlikler tarih filtresiyle zaten gizlenir; dokunma.
    // Başlamış ama bitmemiş (devam eden sergi/festival) etkinlik denetime girer.
    const end = e.endDate && e.endDate.getTime() >= e.startDate.getTime() ? e.endDate : e.startDate;
    if (end.getTime() < now.getTime()) continue;
    const list = byPlatform.get(e.externalPlatform) ?? [];
    list.push(e);
    byPlatform.set(e.externalPlatform, list);
  }

  const plan: FreshnessPlan = { staleIds: [], platforms: {}, warnings: [] };

  for (const [platform, events] of byPlatform) {
    const h = scan[platform];
    const hist = history[platform] ?? { healthyRunTimes: [], healthyRunFetched: [] };
    const baseline = median(hist.healthyRunFetched);
    const lowVolume = (baseline ?? h?.fetched ?? 0) < o.lowVolumeThreshold;
    const base: Omit<FreshnessPlatformPlan, 'action'> = {
      published: events.length,
      candidates: 0,
      keptMultiSource: 0,
      waitingMoreScans: 0,
      lowVolume,
      baselineFetched: baseline
    };

    if (!h || h.outcome !== 'success') {
      plan.platforms[platform] = { ...base, action: 'skipped_unhealthy' };
      plan.warnings.push(`${platform}: tarama başarılı değil (${h?.outcome ?? 'çalışmadı'}); güncellik işlemi yapılmadı`);
      continue;
    }
    if (!isScanTrustworthy(h)) {
      plan.platforms[platform] = { ...base, action: 'skipped_incomplete' };
      plan.warnings.push(`${platform}: tarama eksik (sayfa/kesilme/zaman aşımı/hız sınırı); güncellik işlemi yapılmadı`);
      continue;
    }
    if (baseline !== null && h.fetched < baseline * o.minVolumeRatio) {
      plan.platforms[platform] = { ...base, action: 'skipped_volume_drop' };
      plan.warnings.push(`${platform}: hacim düştü (${h.fetched} < medyan ${baseline} × ${o.minVolumeRatio}); işlem yapılmadı`);
      continue;
    }

    const seen = new Set(h.seenExternalIds ?? []);
    // Bu çalıştırma dahil tam tarama zamanları
    const healthyTimes = [...hist.healthyRunTimes.map((d) => d.getTime()), now.getTime()];
    const candidates: string[] = [];
    let keptMulti = 0;
    let waiting = 0;
    for (const e of events) {
      if (e.externalEventId && seen.has(e.externalEventId)) continue;
      const last = e.lastScrapedAt?.getTime() ?? 0;
      if (last >= cutoff) continue;
      if (e.otherSourceLastSeenAt && e.otherSourceLastSeenAt.getTime() >= cutoff) {
        keptMulti++;
        continue;
      }
      const missesSince = healthyTimes.filter((t) => t > last).length;
      if (missesSince < o.minHealthyMisses) {
        waiting++;
        continue;
      }
      candidates.push(e.id);
    }
    base.candidates = candidates.length;
    base.keptMultiSource = keptMulti;
    base.waitingMoreScans = waiting;

    if (lowVolume) {
      if (candidates.length > o.lowVolumeMaxStale) {
        plan.platforms[platform] = { ...base, action: 'skipped_low_volume_cap' };
        plan.warnings.push(`${platform}: düşük hacimli kaynak; ${candidates.length} aday > ${o.lowVolumeMaxStale}; işlem yapılmadı`);
        continue;
      }
    } else if (events.length > 0 && candidates.length / events.length > o.maxUnpublishRatio) {
      plan.platforms[platform] = { ...base, action: 'skipped_ratio' };
      plan.warnings.push(
        `${platform}: ${candidates.length}/${events.length} aday (> %${Math.round(o.maxUnpublishRatio * 100)}); tarayıcı kırık olabilir, işlem yapılmadı`
      );
      continue;
    }

    plan.platforms[platform] = { ...base, action: 'apply' };
    plan.staleIds.push(...candidates);
  }

  return plan;
}

export type FreshnessMode = 'off' | 'dry_run' | 'apply';

/** DISCOVERY_FRESHNESS_MODE: varsayılan dry_run (yalnızca raporlar). */
export function getFreshnessMode(env: Record<string, string | undefined> = process.env): FreshnessMode {
  const v = env.DISCOVERY_FRESHNESS_MODE?.trim().toLowerCase();
  if (v === 'apply' || v === 'off') return v;
  return 'dry_run';
}

/**
 * Çalışma modu (GÖREV 06.2) — DISCOVERY_IMPORT_MODE:
 *   fetch_only — kaynaklar çekilir ve doğrulanır; DB'ye hiçbir etkinlik/inceleme yazılmaz
 *   dry_run    — (varsayılan) + mevcut kayıtlarla eşleştirme/plan raporu; yazma yok
 *   import     — etkinlikler oluşturulur/güncellenir, inceleme kuyruğu yazılır
 * Freshness yalnızca `import` + DISCOVERY_FRESHNESS_MODE=apply iken taslağa alır.
 */
export type ImportMode = 'fetch_only' | 'dry_run' | 'import';

export function getImportMode(env: Record<string, string | undefined> = process.env): ImportMode {
  const v = env.DISCOVERY_IMPORT_MODE?.trim().toLowerCase();
  if (v === 'import' || v === 'fetch_only') return v;
  return 'dry_run';
}

export function effectiveFreshnessMode(
  env: Record<string, string | undefined> = process.env
): FreshnessMode {
  const f = getFreshnessMode(env);
  if (f === 'apply' && getImportMode(env) !== 'import') return 'dry_run';
  return f;
}
