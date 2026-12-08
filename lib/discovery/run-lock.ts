import { prisma } from '@/lib/db/prisma';

/**
 * Eşzamanlı tarama koruması (GÖREV 06.2).
 *
 * Cron ve admin "Şimdi çek" aynı anda tetiklenirse iki tarama aynı kayıtları
 * yarışarak yazabilir. `pg_advisory_xact_lock` ile tek işlem içinde "çalışan
 * tarama var mı?" kontrolü + yeni kayıt oluşturma atomik yapılır.
 * Süresi aşmış (çökmüş) çalışmalar `failed` olarak kapatılır.
 *
 * Kilit modeli (GÖREV 06.3 denetimi):
 * - Advisory kilit YALNIZ bu kısa işlem süresince tutulur (kontrol + insert,
 *   milisaniyeler). 230 sn'lik tarama boyunca açık işlem/kilit YOKTUR.
 * - Taramanın kendisini koruyan şey `scrape_runs.status='running'` satırıdır
 *   (kira/lease): STALE_RUN_MS (10 dk) içinde başka tarama başlamaz; süre
 *   aşılırsa satır kapatılır. Çalışma bitince `finishedAt` ile serbest kalır.
 * - `pg_advisory_xact_lock` işlem kapsamlıdır: PgBouncer/Neon pooler işlem
 *   modunda güvenlidir (oturum kapsamlı `pg_advisory_lock` güvenli olmazdı).
 *   Prisma interaktif işlemi tek bağlantıda yürütür.
 */

export const SCRAPE_LOCK_KEY = 'biletfeed:scrape-events';
/** route maxDuration 300 sn; bundan uzun "running" kalan kayıt çökmüş sayılır */
export const STALE_RUN_MS = 10 * 60_000;

export type AcquireResult =
  | { acquired: true; runId: string; closedStale: number }
  | { acquired: false; runningRunId: string; startedAt: Date };

export async function acquireScrapeRun(now: Date = new Date()): Promise<AcquireResult> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${SCRAPE_LOCK_KEY}))`;

    const staleBefore = new Date(now.getTime() - STALE_RUN_MS);
    const closed = await tx.scrapeRun.updateMany({
      where: { status: 'running', startedAt: { lt: staleBefore } },
      data: { status: 'failed', finishedAt: now, errors: ['Çalışma süre sınırında tamamlanmadı (kilit temizliği)'] }
    });

    const running = await tx.scrapeRun.findFirst({
      where: { status: 'running', startedAt: { gte: staleBefore } },
      orderBy: { startedAt: 'desc' },
      select: { id: true, startedAt: true }
    });
    if (running) return { acquired: false, runningRunId: running.id, startedAt: running.startedAt };

    const run = await tx.scrapeRun.create({ data: { status: 'running' }, select: { id: true } });
    return { acquired: true, runId: run.id, closedStale: closed.count };
  });
}
