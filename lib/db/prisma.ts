import { PrismaClient } from '@prisma/client';
import {
  buildDatasourceUrl,
  getPrismaErrorCode,
  healConnectionPool,
  isConnectionLost,
  isReadOperation,
  runWithConnectionPolicy,
  singleFlight
} from '@/lib/db/connection-policy';
import {
  DatabaseWriteBlockedError,
  evaluatePreviewDatabaseTarget,
  isAllowedInReadOnlyMode,
  isDatabaseWriteBlocked,
  needsPreviewDatabaseTargetCheck,
  type PreviewTargetVerdict
} from '@/lib/runtime/deployment-env';

export function createPrismaClient(
  rawUrl: string | undefined = process.env.DATABASE_URL,
  env: Record<string, string | undefined> = process.env
): PrismaClient {
  const base = new PrismaClient({
    datasourceUrl: buildDatasourceUrl(rawUrl),
    log:
      process.env.NODE_ENV === 'development'
        ? ['error', 'warn']
        : ['error']
  });

  // Uzantısız temel istemci üzerinden sonda: bu kancalara geri girmez.
  // Single-flight: aynı instance'ta eşzamanlı düşen istekler tek temizliği bekler
  // (N istek × M sonda çoğalmasını önler).
  const healPool = singleFlight(() => healConnectionPool(() => base.$queryRaw`SELECT 1`));

  // Bağlantı politikası: bağlantı hatalarını loglar; YALNIZCA P1017'de havuzu
  // temizler ve YALNIZCA okumaları bir kez yeniden dener. Yazmalar asla tekrar edilmez.
  // Uzantı yalnızca `query` kancası ekler; model/sonuç tiplerini değiştirmez.
  // Bu yüzden mevcut `PrismaClient` / `Prisma.TransactionClient` imzalarıyla
  // uyum için temel tip olarak dışa aktarılır (çalışma zamanında uzantı aktif).
  const policy = base.$extends({
    name: 'connection-policy',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          return runWithConnectionPolicy({ model, operation }, () => query(args), {
            heal: healPool
          });
        }
      }
    }
  });

  // Preview hedef doğrulaması (FAZ 7.1): PREVIEW_DB_ISOLATED=true yalnızca beyandır.
  // İlk yazmadan önce bağlı veritabanının Neon timeline kimliği okunur; production
  // ise veya okunamıyorsa yazma yok. Olumlu sonuç instance boyunca önbelleğe alınır;
  // sonda başarısız olursa önbelleğe alınmaz (sonraki yazmada yeniden okunur).
  let targetVerdict: Promise<PreviewTargetVerdict> | null = null;
  const verifyPreviewTarget = (): Promise<PreviewTargetVerdict> => {
    if (!targetVerdict) {
      targetVerdict = base
        .$queryRaw<{ timeline: string | null }[]>`SELECT current_setting('neon.timeline_id', true) AS timeline`
        .then((rows) => {
          const verdict = evaluatePreviewDatabaseTarget(rows[0]?.timeline, env);
          if (!verdict.allowed) {
            console.error('[db] preview_target_blocked', JSON.stringify({ reason: verdict.reason }));
          }
          return verdict;
        })
        .catch(() => {
          targetVerdict = null;
          return { allowed: false, reason: 'probe_failed' };
        });
    }
    return targetVerdict;
  };

  // Preview salt okunur koruması (GÖREV 01.2): Preview production veritabanına
  // bağlıyken hiçbir yazma (model işlemi veya $executeRaw) çalışmaz.
  // Production'da ve yerelde bu uzantı hiç eklenmez.
  const extended = isDatabaseWriteBlocked(env)
    ? policy.$extends({
        name: 'preview-read-only',
        query: {
          $allOperations({ model, operation, args, query }) {
            if (!isAllowedInReadOnlyMode(operation, isReadOperation)) {
              throw new DatabaseWriteBlockedError(model, operation);
            }
            return query(args);
          }
        }
      })
    : needsPreviewDatabaseTargetCheck(env)
      ? policy.$extends({
          name: 'preview-target-guard',
          query: {
            async $allOperations({ model, operation, args, query }) {
              if (!isAllowedInReadOnlyMode(operation, isReadOperation)) {
                const verdict = await verifyPreviewTarget();
                if (!verdict.allowed) throw new DatabaseWriteBlockedError(model, operation, verdict.reason);
              }
              return query(args);
            }
          }
        })
      : policy;

  // `$transaction` başlangıcı (BEGIN) model işlemi değildir; ölü bağlantıda
  // kancaya girmeden düşer. Transaction (ödeme/sipariş/bilet yazması) ASLA
  // yeniden denenmez; yalnızca havuz temizlenir ki PSP'nin tekrar callback'i
  // ve sonraki istekler sağlam bağlantı alsın.
  const transaction = extended.$transaction.bind(extended) as (...a: unknown[]) => Promise<unknown>;
  const guardedTransaction = async (...args: unknown[]) => {
    try {
      return await transaction(...args);
    } catch (error) {
      if (isConnectionLost(error)) {
        const heal = await healPool();
        console.error(
          '[db] connection_error',
          JSON.stringify({
            code: getPrismaErrorCode(error),
            model: null,
            operation: '$transaction',
            retry: false,
            healProbes: heal.probes,
            healthy: heal.healthy
          })
        );
      }
      throw error;
    }
  };

  const client = new Proxy(extended, {
    get(target, prop) {
      if (prop === '$transaction') return guardedTransaction;
      return Reflect.get(target, prop, target);
    }
  });
  return client as unknown as PrismaClient;
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Süreç başına TEK istemci. Production'da da globalThis'e yazılır: Next.js aynı
 * modülü farklı paket katmanlarında (RSC / SSR / route handler) ayrı ayrı
 * değerlendirebilir; her kopya kendi havuzunu açarsa bağlantı sayısı katlanır.
 */
export const prisma: PrismaClient = globalForPrisma.prisma ?? createPrismaClient();
globalForPrisma.prisma = prisma;

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

/**
 * @deprecated Artık işlem yapmaz; yeni kodda çağırmayın.
 *
 * Eskiden her istekte `SELECT 1` çalıştırıp hata halinde tüm istemciyi
 * `$disconnect()` + `$connect()` ile yeniliyordu. Bu (a) her isteğe ek bir
 * gidiş-dönüş ve havuz bağlantısı ekliyor, (b) Fluid Compute'ta aynı instance'taki
 * eşzamanlı isteklerin sorgularını yarıda kesiyor, (c) P1017 mesajını
 * ("Server has closed the connection") zaten yakalamıyordu. Kopan bağlantı
 * kurtarması artık `connection-policy` uzantısında (okuma işlemleri için) yapılır.
 * 128 çağrı noktası davranış değişikliği olmadan kalsın diye fonksiyon korunuyor.
 */
export async function ensureDbConnection(): Promise<void> {
  // no-op
}
