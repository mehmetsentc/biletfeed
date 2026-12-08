/**
 * Keşif kaynağını FETCH-ONLY çalıştırır. Bu betik veritabanına hiç bağlanmaz.
 * (Cron'daki `DISCOVERY_IMPORT_MODE=fetch_only` ise operasyonel `scrape_runs` satırı yazar.)
 * Kaynak kapıları (izin + anahtar + DISCOVERY_SOURCES_ENABLED) aynen uygulanır.
 *
 *   DISCOVERY_SOURCES_ENABLED=izmir-acik-veri npx tsx scripts/discovery/fetch-only.ts izmir-acik-veri
 */
import { scraperAdapters } from '@/lib/scraper/platforms';
import { getSourceById, runSources } from '@/lib/discovery/sources';
import { validateScrapedEvent, summarizeValidation } from '@/lib/discovery/validate';
import { classifyEventTiming } from '@/lib/discovery/event-timing';

async function main() {
  const id = process.argv[2] ?? 'izmir-acik-veri';
  const def = getSourceById(id);
  if (!def) throw new Error(`Bilinmeyen kaynak: ${id}`);
  const adapters = scraperAdapters.filter((a) => a.platform === def.platform);
  const { results, reports } = await runSources(adapters, { totalBudgetMs: 60_000 });
  const now = new Date();
  for (const rep of reports) {
    console.log(JSON.stringify({ source: rep.sourceId, outcome: rep.outcome, reason: rep.reason, fetched: rep.fetched, http: rep.http, durationMs: rep.durationMs }));
  }
  const events = results.flatMap((r) => r.events);
  const validations = events.map((e) => validateScrapedEvent(e, now));
  console.log(JSON.stringify({ validation: summarizeValidation(validations) }));
  for (const [i, e] of events.entries()) {
    const v = validations[i]!;
    console.log(
      JSON.stringify({
        externalId: e.externalId,
        title: e.title,
        city: e.citySlug,
        locationStatus: e.locationStatus,
        venue: e.venue ?? null,
        start: e.startDate.toISOString(),
        end: e.endDate.toISOString(),
        timing: classifyEventTiming(e.startDate, e.endDate, now),
        isFree: e.isFree,
        priceKnown: e.priceKnown,
        ticketUrl: e.ticketUrl ?? null,
        category: e.categorySlug,
        tags: e.tags,
        cover: e.coverImage || '(kopyalanmadı)',
        valid: v.valid,
        errors: v.errors.map((x) => x.code),
        warnings: v.warnings.map((x) => x.code)
      })
    );
  }
  for (const r of results) for (const err of r.errors) console.log('not:', err);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
