/**
 * Veritabanı bağlantı politikası — saf (DB'siz test edilebilir) yardımcılar.
 *
 * Kök neden özeti (2026-12-07, GÖREV 01 — yerel PostgreSQL ile ölçüldü):
 * - P1017 "Server has closed the connection": Prisma havuzundaki boşta bekleyen
 *   bağlantı sunucu/pooler/ağ tarafından kapatılıyor. Prisma 6.19 varsayılan
 *   modda (prepared statement önbelleği açık) ölü bağlantıyı `findFirst`,
 *   `findMany`, `create` ve ham sorgu hatalarında havuzdan ATMIYOR; aynı ölü
 *   bağlantı tekrar tekrar kullanılıp P1017 üretmeye devam ediyor. `pgbouncer=true`
 *   modunda ise ilk hatada atılıyor ve sonraki sorgu yeni bağlantıyla başarılı.
 * - P2024 "Timed out fetching a new connection": yanıt döndükten sonra
 *   beklenmeyen (fire-and-forget) DB işleri ve sınırsız paralel işler 5'lik
 *   havuzu tüketiyor / dondurulmuş instance'ta bekleme süresi doluyor.
 *
 * Bu dosya yalnızca güvenli, ölçülü önlemleri içerir:
 * 1. Boştaki bağlantıların ömrünü kısaltmak (sunucu kapatmadan istemci kapatsın)
 *    ve Neon pooler (PgBouncer transaction mode) adresinde `pgbouncer=true`
 *    (Prisma'nın PgBouncer için belgelenmiş modu; ölü bağlantıyı havuzdan atar).
 * 2. Bağlantı kopması (YALNIZCA P1017) görüldüğünde havuzu ucuz `SELECT 1`
 *    sondalarıyla temizlemek (her başarısız sonda bir ölü bağlantıyı atar;
 *    dondurulan instance'ta tüm bağlantılar birlikte ölür). Temizlik
 *    single-flight'tır: aynı anda düşen N istek tek bir temizliği bekler.
 *    Ardından YALNIZCA okuma işlemlerini YALNIZCA bir kez yeniden denemek. Yazma işlemleri (sipariş,
 *    ödeme, bilet) asla otomatik yeniden denenmez — çift kayıt riski.
 * 3. P1001 (sunucuya ulaşılamıyor — DB tamamen kapalı) için sonda/yeniden deneme
 *    YAPILMAZ: ölçüm (GÖREV 01.1) DB kapalıyken 50 isteğin 500 sonda ürettiğini
 *    gösterdi; her sonda connect_timeout kadar bekleyebileceğinden istekler
 *    uzar ve kapalı DB'ye yük biner. Hata hızlıca yüzeye çıkar.
 * 4. P2024 (havuz dolu) yeniden denenmez: yükü artırır, sorunu gizler.
 */

/** Prisma model okuma işlemleri — yan etkisiz, yeniden denenebilir. */
const READ_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy'
]);

/**
 * Mevcut (havuzdaki) bağlantı sunucu/pooler/ağ tarafından koparıldı — havuz
 * temizlenip yeni bağlantı açılabilir. P1001 (ulaşılamıyor) bilinçli olarak
 * dışarıda: yeni bağlantı da açılamaz, sondalamak yalnızca gecikme ve yük ekler.
 */
const CONNECTION_LOST_CODES = new Set(['P1017']);

/** Havuz temizliğinde en fazla sonda sayısı (varsayılan havuz 5; pay bırakıldı). */
export const MAX_HEAL_PROBES = 10;

export function isConnectionLost(error: unknown): boolean {
  const code = getPrismaErrorCode(error);
  return code !== null && CONNECTION_LOST_CODES.has(code);
}

/**
 * Ölü bağlantıları havuzdan atar: sonda başarılı olana kadar (en fazla
 * `maxProbes`) çalıştırır. Hata fırlatmaz; kaç sonda kullanıldığını döndürür.
 */
export async function healConnectionPool(
  probe: () => Promise<unknown>,
  maxProbes = MAX_HEAL_PROBES
): Promise<{ probes: number; healthy: boolean }> {
  for (let i = 1; i <= maxProbes; i++) {
    try {
      await probe();
      return { probes: i, healthy: true };
    } catch (error) {
      if (!isConnectionLost(error)) return { probes: i, healthy: false };
    }
  }
  return { probes: maxProbes, healthy: false };
}

/**
 * Aynı anda gelen çağrıların tek bir yürütmeyi paylaşmasını sağlar
 * (single-flight). Yürütme bitince (başarılı/başarısız) sonraki çağrı yeni
 * yürütme başlatır. Hata fırlatan fonksiyonlarla da güvenlidir.
 */
export function singleFlight<T>(fn: () => Promise<T>): () => Promise<T> {
  let inFlight: Promise<T> | null = null;
  return () => {
    if (!inFlight) {
      inFlight = fn().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  };
}

/** İzlenen (loglanan) bağlantı hatası kodları. */
const CONNECTION_ERROR_CODES = new Set(['P1017', 'P1001', 'P1002', 'P2024']);

/**
 * Boştaki bağlantı ömrü (saniye). Prisma varsayılanı 300 sn; Neon compute
 * varsayılan askıya alma süresi de 5 dk olduğundan ölü bağlantı penceresi
 * oluşuyor. 60 sn'de istemci tarafında kapatmak bu pencereyi daraltır.
 */
export const DEFAULT_MAX_IDLE_CONNECTION_LIFETIME_SEC = 60;

export function getPrismaErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

export function isConnectionError(error: unknown): boolean {
  const code = getPrismaErrorCode(error);
  return code !== null && CONNECTION_ERROR_CODES.has(code);
}

export function isReadOperation(operation: string): boolean {
  return READ_OPERATIONS.has(operation);
}

/** Yalnızca okuma + bağlantı kopması → tek seferlik yeniden deneme. */
export function shouldRetryRead(operation: string, error: unknown): boolean {
  if (!isReadOperation(operation)) return false;
  const code = getPrismaErrorCode(error);
  return code !== null && CONNECTION_LOST_CODES.has(code);
}

/**
 * DATABASE_URL'e eksik havuz parametrelerini ekler. Ortamda açıkça verilmiş
 * değerlere DOKUNMAZ (env her zaman önceliklidir). URL ayrıştırılamazsa
 * olduğu gibi döner. Dönen değer gizlidir — asla loglanmamalı.
 */
export function buildDatasourceUrl(
  rawUrl: string | undefined,
  options: { maxIdleConnectionLifetimeSec?: number } = {}
): string | undefined {
  if (!rawUrl) return rawUrl;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return rawUrl;
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') return rawUrl;

  const idle = options.maxIdleConnectionLifetimeSec ?? DEFAULT_MAX_IDLE_CONNECTION_LIFETIME_SEC;
  if (!url.searchParams.has('max_idle_connection_lifetime')) {
    url.searchParams.set('max_idle_connection_lifetime', String(idle));
  }
  // `pgbouncer=true`: Neon pooler (PgBouncer transaction mode) için zaten doğru
  // mod. Ölçüm: bu modda Prisma ölü bağlantıyı ilk hatada havuzdan atıyor;
  // varsayılan modda (doğrudan bağlantı dahil) atmıyor ve istemci kalıcı olarak
  // P1017'de kalıyor. Bu yüzden her PostgreSQL adresine uygulanır (env'de açıkça
  // verilmişse dokunulmaz). Migration CLI bu fonksiyonu kullanmaz.
  if (!url.searchParams.has('pgbouncer')) {
    url.searchParams.set('pgbouncer', 'true');
  }
  return url.toString();
}

export function isNeonPoolerHost(hostname: string): boolean {
  return /-pooler\./i.test(hostname);
}

/** Loglama için yalnızca gizli olmayan havuz parametrelerini döndürür. */
export function describePoolParams(datasourceUrl: string | undefined): Record<string, string> {
  if (!datasourceUrl) return {};
  try {
    const url = new URL(datasourceUrl);
    const keys = [
      'connection_limit',
      'pool_timeout',
      'connect_timeout',
      'socket_timeout',
      'max_idle_connection_lifetime',
      'pgbouncer'
    ];
    const out: Record<string, string> = { pooler: String(url.hostname.includes('-pooler')) };
    for (const key of keys) {
      const value = url.searchParams.get(key);
      if (value !== null) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

type QueryContext = { model?: string; operation: string };

/**
 * Bir Prisma sorgusunu bağlantı politikasıyla çalıştırır: bağlantı hatalarını
 * yapılandırılmış biçimde loglar, okuma işlemlerini bir kez yeniden dener.
 */
export async function runWithConnectionPolicy<T>(
  ctx: QueryContext,
  execute: () => Promise<T>,
  deps: {
    log?: (entry: Record<string, unknown>) => void;
    sleep?: (ms: number) => Promise<void>;
    /** Bağlantı kopmasında havuzu temizler (bkz. healConnectionPool). */
    heal?: () => Promise<{ probes: number; healthy: boolean }>;
    retryDelayMs?: number;
  } = {}
): Promise<T> {
  const log = deps.log ?? ((entry) => console.error('[db] connection_error', JSON.stringify(entry)));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const startedAt = Date.now();

  try {
    return await execute();
  } catch (error) {
    if (!isConnectionError(error)) throw error;
    const code = getPrismaErrorCode(error);
    const retry = shouldRetryRead(ctx.operation, error);
    // Yazma yeniden denenmez ama havuz yine temizlenir: sonraki istekler
    // aynı ölü bağlantılara düşmesin. Temizlik yalnızca P1017'de.
    const heal = isConnectionLost(error) && deps.heal ? await deps.heal() : null;
    log({
      code,
      model: ctx.model ?? null,
      operation: ctx.operation,
      durationMs: Date.now() - startedAt,
      retry,
      ...(heal ? { healProbes: heal.probes, healthy: heal.healthy } : {})
    });
    if (!retry) throw error;

    await sleep(deps.retryDelayMs ?? 50);
    const retryStartedAt = Date.now();
    try {
      return await execute();
    } catch (retryError) {
      if (isConnectionError(retryError)) {
        log({
          code: getPrismaErrorCode(retryError),
          model: ctx.model ?? null,
          operation: ctx.operation,
          durationMs: Date.now() - retryStartedAt,
          retry: false,
          retryFailed: true
        });
      }
      throw retryError;
    }
  }
}
