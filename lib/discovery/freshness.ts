import type { ExternalPlatform } from '@prisma/client';

/**
 * Harici etkinlik güncelliği (GÖREV 06).
 *
 * Kaynak platformdan kaldırılan (iptal, ertelenmiş, satıştan çekilmiş)
 * etkinlikler BiletFeed'de yayında kalmamalı. Ama bir platformun taraması
 * başarısız olduğunda o platformun TÜM etkinliklerini yayından kaldırmak
 * felaket olur. Kurallar:
 *
 * 1. Yalnızca bu çalıştırmada SAĞLIKLI taranan platformlar değerlendirilir
 *    (hata yok ve en az `minFetchedForTrust` kayıt geldi).
 * 2. Etkinlik `graceDays` gündür görülmediyse (lastScrapedAt) aday olur.
 * 3. Bir platformda adayların oranı `maxUnpublishRatio`'yu aşarsa o platform
 *    için hiçbir şey yapılmaz (tarayıcı kırılmış olabilir) — uyarı üretilir.
 * 4. İşlem silme değil, `status: draft` (geri alınabilir). Saf fonksiyon.
 */

export interface FreshnessCandidate {
  id: string;
  externalPlatform: ExternalPlatform | null;
  lastScrapedAt: Date | null;
  startDate: Date;
}

export interface PlatformRunHealth {
  fetched: number;
  errors: number;
}

export interface FreshnessOptions {
  now?: Date;
  graceDays?: number;
  minFetchedForTrust?: number;
  maxUnpublishRatio?: number;
}

export interface FreshnessPlan {
  unpublishIds: string[];
  /** platform → { published, stale, action } */
  platforms: Record<
    string,
    { published: number; stale: number; action: 'apply' | 'skipped_unhealthy' | 'skipped_ratio' }
  >;
  warnings: string[];
}

export const FRESHNESS_DEFAULTS = {
  graceDays: 3,
  minFetchedForTrust: 10,
  maxUnpublishRatio: 0.3
} as const;

export function planStaleExternalEvents(
  published: FreshnessCandidate[],
  runHealth: Record<string, PlatformRunHealth>,
  options: FreshnessOptions = {}
): FreshnessPlan {
  const now = options.now ?? new Date();
  const graceDays = options.graceDays ?? FRESHNESS_DEFAULTS.graceDays;
  const minFetched = options.minFetchedForTrust ?? FRESHNESS_DEFAULTS.minFetchedForTrust;
  const maxRatio = options.maxUnpublishRatio ?? FRESHNESS_DEFAULTS.maxUnpublishRatio;
  const cutoff = now.getTime() - graceDays * 86400_000;

  const byPlatform = new Map<string, FreshnessCandidate[]>();
  for (const e of published) {
    if (!e.externalPlatform) continue;
    // Geçmiş etkinlikler zaten tarih filtresiyle gizlenir; dokunma
    if (e.startDate.getTime() < now.getTime()) continue;
    const list = byPlatform.get(e.externalPlatform) ?? [];
    list.push(e);
    byPlatform.set(e.externalPlatform, list);
  }

  const plan: FreshnessPlan = { unpublishIds: [], platforms: {}, warnings: [] };

  for (const [platform, events] of byPlatform) {
    const stale = events.filter((e) => !e.lastScrapedAt || e.lastScrapedAt.getTime() < cutoff);
    const health = runHealth[platform];
    const healthy = !!health && health.errors === 0 && health.fetched >= minFetched;

    if (!healthy) {
      plan.platforms[platform] = { published: events.length, stale: stale.length, action: 'skipped_unhealthy' };
      if (stale.length) {
        plan.warnings.push(
          `${platform}: tarama sağlıklı değil (çekilen ${health?.fetched ?? 0}, hata ${health?.errors ?? 'yok-kayıt'}); ${stale.length} eski kayıt yayında bırakıldı`
        );
      }
      continue;
    }

    if (events.length > 0 && stale.length / events.length > maxRatio) {
      plan.platforms[platform] = { published: events.length, stale: stale.length, action: 'skipped_ratio' };
      plan.warnings.push(
        `${platform}: ${stale.length}/${events.length} kayıt eski (> %${Math.round(maxRatio * 100)}); tarayıcı kırık olabilir, işlem yapılmadı`
      );
      continue;
    }

    plan.platforms[platform] = { published: events.length, stale: stale.length, action: 'apply' };
    plan.unpublishIds.push(...stale.map((e) => e.id));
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
