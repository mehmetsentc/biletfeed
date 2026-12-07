/**
 * Readiness (hazırlık) kontrolü — GÖREV 01.2.
 *
 * Liveness (`/api/health`): süreç ayakta mı? DB'ye dokunmaz.
 * Readiness (`/api/health/ready`): uygulama istek karşılayabilir mi? Tek bir
 * `SELECT 1` ile veritabanı bağlantısını dener.
 *
 * Havuzu korumak için:
 * - Sonuç instance başına `CACHE_TTL_MS` boyunca önbelleklenir.
 * - Eşzamanlı istekler tek sorguyu paylaşır (single-flight).
 * - Sorgu `TIMEOUT_MS` sonra "fail" sayılır (yanıt bekletilmez).
 * Yanıtta hata ayrıntısı, adres veya şema bilgisi bulunmaz; hata kodu yalnızca
 * sunucu loguna yazılır.
 */
import { getPrismaErrorCode, singleFlight } from '@/lib/db/connection-policy';

export const READINESS_CACHE_TTL_MS = 10_000;
export const READINESS_TIMEOUT_MS = 2_000;

export type ReadinessResult = { ready: boolean; database: 'ok' | 'fail'; checkedAt: number };

export function createReadinessCheck(
  probe: () => Promise<unknown>,
  opts: { ttlMs?: number; timeoutMs?: number; now?: () => number; log?: (entry: Record<string, unknown>) => void } = {}
) {
  const ttlMs = opts.ttlMs ?? READINESS_CACHE_TTL_MS;
  const timeoutMs = opts.timeoutMs ?? READINESS_TIMEOUT_MS;
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((entry) => console.error('[health] readiness_failed', JSON.stringify(entry)));
  let cached: ReadinessResult | null = null;

  const run = singleFlight(async (): Promise<ReadinessResult> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = now();
    try {
      await Promise.race([
        probe(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })), timeoutMs);
        })
      ]);
      cached = { ready: true, database: 'ok', checkedAt: now() };
    } catch (error) {
      log({ code: getPrismaErrorCode(error) ?? 'UNKNOWN', durationMs: now() - started });
      cached = { ready: false, database: 'fail', checkedAt: now() };
    } finally {
      if (timer) clearTimeout(timer);
    }
    return cached;
  });

  return async function check(): Promise<ReadinessResult> {
    if (cached && now() - cached.checkedAt < ttlMs) return cached;
    return run();
  };
}
