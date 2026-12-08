/**
 * İzole (yerel, silinebilir) PostgreSQL üzerinde gerçek kaynakla pilot doğrulama:
 * fetch_only → dry_run → import → import (tekrar; mükerrer kontrolü).
 *
 * YALNIZCA localhost veritabanı kabul edilir; production/Neon adresiyle çalışmaz.
 * Kaynağın kullanıcı yayın onayı yalnızca bu süreçte, bellekte açılır (kod değişmez).
 *
 *   DATABASE_URL=postgresql://...@localhost:5432/<izole_db> NODE_USE_ENV_PROXY=1 \
 *     npx tsx scripts/discovery/isolated-pilot.ts izmir-acik-veri
 */
import { PrismaClient } from '@prisma/client';

const LOCAL = /^postgres(ql)?:\/\/[^@]+@(localhost|127\.0\.0\.1)(:\d+)?\//;

async function main() {
  const url = process.env.DATABASE_URL ?? '';
  if (!LOCAL.test(url)) throw new Error('Yalnızca localhost izole veritabanı kabul edilir');
  const sourceId = process.argv[2] ?? 'izmir-acik-veri';
  process.env.VERCEL_ENV = '';
  process.env.DISCOVERY_SOURCES_ENABLED = sourceId;
  process.env.DISCOVERY_FRESHNESS_MODE = 'off';

  const { getSourceById } = await import('@/lib/discovery/sources');
  const def = getSourceById(sourceId);
  if (!def?.platform) throw new Error(`Bilinmeyen kaynak: ${sourceId}`);
  (def.userApproval as { approved: boolean }).approved = true;
  const { runEventScrapeJob } = await import('@/lib/scraper/sync');

  const db = new PrismaClient({ datasourceUrl: url });
  const counts = async () => ({
    events: await db.event.count(),
    sourceEvents: await db.event.count({ where: { externalPlatform: def.platform! } }),
    venues: await db.venue.count(),
    ticketTypes: await db.ticketType.count(),
    orders: await db.order.count(),
    orderItems: await db.orderItem.count(),
    review: await db.discoveryReviewItem.count().catch(() => -1),
    externalSources: await db.eventExternalSource.count().catch(() => -1),
    scrapeRuns: await db.scrapeRun.count()
  });

  // Önceden var olan (ör. sentetik test) kayıtlar raporda ayrılır
  const preIds = new Set(
    (await db.event.findMany({ where: { externalPlatform: def.platform }, select: { id: true } })).map((e) => e.id)
  );

  for (const mode of ['fetch_only', 'dry_run', 'import', 'import'] as const) {
    process.env.DISCOVERY_IMPORT_MODE = mode;
    const before = await counts();
    const res = await runEventScrapeJob();
    const after = await counts();
    const delta = Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v - before[k as keyof typeof before]]));
    console.log(
      JSON.stringify({
        mode,
        status: res.status,
        fetched: res.stats.totalFetched,
        created: res.stats.totalCreated,
        updated: res.stats.totalUpdated,
        skipped: res.stats.totalSkipped,
        deduped: res.stats.totalDeduped,
        plan: res.stats.discovery?.plan,
        errors: res.stats.errors.slice(0, 5),
        delta
      })
    );
  }

  const evs = await db.event.findMany({
    where: { externalPlatform: def.platform, id: { notIn: [...preIds] } },
    select: {
      id: true, externalEventId: true, title: true, status: true, startDate: true, endDate: true, basePrice: true, listingType: true,
      externalUrl: true, coverImage: true, tags: true, description: true,
      city: { select: { slug: true } }, venue: { select: { name: true } }
    }
  });
  const ids = evs.map((e) => e.externalEventId);
  console.log(JSON.stringify({ storedEvents: evs.length, uniqueExternalIds: new Set(ids).size }));
  for (const e of evs) console.log(JSON.stringify({ ...e, description: `${(e.description ?? '').slice(0, 80)}…` }));
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
