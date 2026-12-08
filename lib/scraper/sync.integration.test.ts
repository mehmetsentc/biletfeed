/**
 * Keşif senkronizasyonu entegrasyon testleri (gerçek PostgreSQL, sahte kaynak).
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *
 *   DB_INTEGRATION_URL=postgresql://postgres:postgres@localhost:5432/biletfeed_disc_it \
 *   DATABASE_URL=$DB_INTEGRATION_URL npx vitest run lib/scraper/sync.integration.test.ts
 *
 * Hiçbir dış siteye istek atılmaz: kaynak adaptörü sahte (vi.mock). Kapsam:
 * kilit (eşzamanlı tarama), fetch_only/dry_run yazmaz, import oluştur/güncelle
 * ve seans ayrımı, iç etkinliğe dokunulmaz, inceleme kuyruğu, güncellik eksik
 * taramada taslağa almaz, finansal tablolara dokunulmaz.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { ScrapedEventRaw, ScraperResult } from '@/lib/scraper/types';

const adapterState = vi.hoisted(() => ({
  result: null as null | (() => import('@/lib/scraper/types').ScraperResult),
  calls: 0
}));

vi.mock('@/lib/scraper/platforms', () => ({
  scraperAdapters: [
    {
      platform: 'IZMIR_ACIK_VERI',
      label: 'İzmir açık veri (sahte)',
      scrapeNewEvents: async () => {
        adapterState.calls += 1;
        return adapterState.result!();
      }
    }
  ]
}));
vi.mock('@/lib/scraper/ai/config', async (orig) => ({
  ...(await orig<typeof import('@/lib/scraper/ai/config')>()),
  isScraperAiReady: () => false
}));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

const DAY = 86400_000;
const tag = `it${Date.now().toString(36)}`;

function future(days: number, hourUtc: number): Date {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d;
}

function raw(over: Partial<ScrapedEventRaw> & { externalId: string; title: string; startDate: Date }): ScrapedEventRaw {
  return {
    platform: 'IZMIR_ACIK_VERI',
    externalUrl: `https://kultursanat.izmir.bel.tr/Etkinlikler/${over.externalId}`,
    ticketUrl: `https://www.biletix.com/etkinlik/${over.externalId}`,
    description: 'AÇIK VERİ METNİ — CC BY 4.0 kapsamında atıfla kullanılabilir, en az kırk karakter uzunluğunda.',
    coverImage: 'https://kultursanat.izmir.bel.tr/afis.jpg',
    citySlug: 'izmir',
    cityName: 'İzmir',
    venue: `${tag} Sahne`,
    categorySlug: 'muzik',
    eventType: 'concert',
    endDate: new Date(over.startDate.getTime() + 3 * 3600_000),
    price: 350,
    isFree: false,
    priceKnown: true,
    locationStatus: 'verified',
    ...over
  };
}

function result(events: ScrapedEventRaw[], complete = true): ScraperResult {
  return {
    platform: 'IZMIR_ACIK_VERI',
    events,
    errors: [],
    completeness: {
      listingPlanned: 1,
      listingOk: complete ? 1 : 0,
      listingFailed: complete ? 0 : 1,
      detailPlanned: events.length,
      detailOk: events.length,
      detailFallback: 0,
      truncated: false,
      complete,
      seenExternalIds: events.map((e) => e.externalId)
    }
  };
}

suite('runEventScrapeJob (gerçek PostgreSQL, sahte kaynak)', () => {
  let db: PrismaClient;
  let runJob: typeof import('./sync').runEventScrapeJob;
  let approval: { approved: boolean };
  const financialCounts = async () => ({
    orders: await db.order.count(),
    orderItems: await db.orderItem.count(),
    // Dış etkinliklere gösterim amaçlı "Harici Platform Bileti" açılır (satış yok);
    // iç etkinliklerin bilet tipleri değişmemeli
    internalTicketTypes: await db.ticketType.count({ where: { event: { listingType: 'internal' } } }),
    refundRequests: await db.orderRefundRequest.count(),
    reconciliations: await db.paymentReconciliation.count()
  });
  let financialBefore: Awaited<ReturnType<typeof financialCounts>>;

  const ourEvents = () =>
    db.event.findMany({ where: { venue: { name: `${tag} Sahne` } }, orderBy: { startDate: 'asc' } });

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.stubEnv('VERCEL_ENV', '');
    vi.stubEnv('DISCOVERY_SOURCES_ENABLED', 'izmir-acik-veri');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    db = new PrismaClient({ datasourceUrl: url });
    await db.scrapeRun.updateMany({ where: { status: 'running' }, data: { status: 'failed', finishedAt: new Date() } });
    runJob = (await import('./sync')).runEventScrapeJob;
    // Pilot kaynağın kullanıcı yayın onayı testte açılır (kodda kapalı)
    const { getSourceById } = await import('@/lib/discovery/sources');
    approval = getSourceById('izmir-acik-veri')!.userApproval as { approved: boolean };
    approval.approved = true;
    financialBefore = await financialCounts();
  });

  beforeEach(() => {
    adapterState.calls = 0;
    vi.stubEnv('DISCOVERY_FRESHNESS_MODE', 'off');
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db?.$disconnect();
  });

  it('kilit: çalışan tarama varken ikinci tetikleme atlanır, kaynağa gidilmez', async () => {
    const running = await db.scrapeRun.create({ data: { status: 'running' } });
    vi.stubEnv('DISCOVERY_IMPORT_MODE', 'import');
    adapterState.result = () => result([raw({ externalId: `${tag}-lock`, title: `${tag} Kilit`, startDate: future(10, 18) })]);
    const r = await runJob();
    expect(r.skipped).toBe(true);
    expect(r.runId).toBe(running.id);
    expect(adapterState.calls).toBe(0);
    await db.scrapeRun.update({ where: { id: running.id }, data: { status: 'failed', finishedAt: new Date() } });
  });

  it('kilit: süresi aşmış "running" kaydı kapatılır ve yeni tarama başlar', async () => {
    const stale = await db.scrapeRun.create({ data: { status: 'running', startedAt: new Date(Date.now() - 20 * 60_000) } });
    vi.stubEnv('DISCOVERY_IMPORT_MODE', 'fetch_only');
    adapterState.result = () => result([]);
    const r = await runJob();
    expect(r.skipped).toBeUndefined();
    expect((await db.scrapeRun.findUnique({ where: { id: stale.id } }))!.status).toBe('failed');
  });

  it('eşzamanlı iki tetiklemeden yalnızca biri çalışır', async () => {
    vi.stubEnv('DISCOVERY_IMPORT_MODE', 'fetch_only');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    adapterState.result = () => result([]);
    const slow = vi.fn(async () => {
      await gate;
      return result([]);
    });
    const platforms = await import('@/lib/scraper/platforms');
    const original = platforms.scraperAdapters[0]!.scrapeNewEvents;
    (platforms.scraperAdapters[0] as { scrapeNewEvents: () => Promise<ScraperResult> }).scrapeNewEvents = slow;
    try {
      const first = runJob();
      await new Promise((r) => setTimeout(r, 300));
      const second = await runJob();
      expect(second.skipped).toBe(true);
      release();
      const done = await first;
      expect(done.skipped).toBeUndefined();
      expect(slow).toHaveBeenCalledTimes(1);
    } finally {
      (platforms.scraperAdapters[0] as { scrapeNewEvents: () => Promise<ScraperResult> }).scrapeNewEvents = original;
    }
  });

  it('fetch_only ve dry_run veritabanına etkinlik/inceleme yazmaz; plan raporlanır', async () => {
    const reviewBefore = await db.discoveryReviewItem.count();
    // dry_run/fetch_only tanımı: YALNIZ scrape_runs satırı (rapor) yazılır;
    // etkinlik, mekan, şehir, kategori, organizatör, bilet tipi, kaynak eşleşmesi yazılmaz
    const refCounts = async () => ({
      events: await db.event.count(),
      venues: await db.venue.count(),
      cities: await db.city.count(),
      categories: await db.category.count(),
      organizers: await db.organizer.count(),
      ticketTypes: await db.ticketType.count(),
      sources: await db.eventExternalSource.count()
    });
    const refBefore = await refCounts();
    const runsBefore = await db.scrapeRun.count();
    adapterState.result = () =>
      result([
        raw({ externalId: `${tag}-a`, title: `${tag} Konser A`, startDate: future(12, 17) }),
        raw({ externalId: `${tag}-x`, title: `${tag} Konumsuz`, startDate: future(12, 17), citySlug: '', cityName: '', locationStatus: 'unknown' })
      ]);
    for (const mode of ['fetch_only', 'dry_run'] as const) {
      vi.stubEnv('DISCOVERY_IMPORT_MODE', mode);
      const r = await runJob();
      expect(r.status).not.toBe('failed');
      expect(await ourEvents()).toHaveLength(0);
      expect(await db.discoveryReviewItem.count()).toBe(reviewBefore);
      const run = await db.scrapeRun.findUnique({ where: { id: r.runId } });
      const disc = (run!.platformStats as Record<string, any>)._discovery;
      expect(disc.mode).toBe(mode);
      expect(disc.review.location_unknown).toBe(1);
      if (mode === 'dry_run') expect(disc.plan.create).toBe(1);
    }
    expect(await refCounts()).toEqual(refBefore);
    expect(await db.scrapeRun.count()).toBe(runsBefore + 2);
  });

  it('import: oluşturur, aynı gün farklı seansları ayırır, telifli içerik kopyalamaz, inceleme yazar', async () => {
    vi.stubEnv('DISCOVERY_IMPORT_MODE', 'import');
    adapterState.result = () =>
      result([
        raw({ externalId: `${tag}-s1`, title: `${tag} Gece Konseri`, startDate: future(14, 16), sessionId: 's1' }),
        raw({ externalId: `${tag}-s2`, title: `${tag} Gece Konseri`, startDate: future(14, 19), sessionId: 's2' }),
        raw({ externalId: `${tag}-x`, title: `${tag} Konumsuz`, startDate: future(14, 17), citySlug: '', cityName: '', locationStatus: 'unknown' })
      ]);
    const r = await runJob();
    expect(r.stats.totalCreated).toBe(2);
    const evs = await ourEvents();
    expect(evs).toHaveLength(2);
    for (const e of evs) {
      expect(e.listingType).toBe('external');
      // Açık lisanslı metin kullanılabilir; görsel hakkı doğrulanmadığından afiş kopyalanmaz
      expect(e.description).toContain('AÇIK VERİ METNİ');
      expect(e.coverImage).not.toBe('https://kultursanat.izmir.bel.tr/afis.jpg');
      expect(e.tags).toContain('kaynak-gorseli-kullanilmadi');
      expect(e.externalUrl).toMatch(/^https:\/\/www\.biletix\.com\//);
    }
    expect(new Set(evs.map((e) => e.dedupeHash)).size).toBe(2);
    expect(await db.eventExternalSource.count({ where: { externalEventId: { startsWith: tag } } })).toBe(2);
    const reviewItems = await db.discoveryReviewItem.findMany({ where: { externalEventId: `${tag}-x` } });
    expect(reviewItems.map((i) => i.reason)).toEqual(['location_unknown']);
    // Konumu bilinmeyen kayıt hiçbir şehre atanmadı
    expect(await db.event.count({ where: { title: `${tag} Konumsuz` } })).toBe(0);
  });

  it('import: aynı dış kimlik ikinci taramada güncellenir (yeni kayıt açılmaz)', async () => {
    vi.stubEnv('DISCOVERY_IMPORT_MODE', 'import');
    const before = await ourEvents();
    adapterState.result = () =>
      result([raw({ externalId: `${tag}-s1`, title: `${tag} Gece Konseri`, startDate: future(14, 16), sessionId: 's1', price: 400 })]);
    const r = await runJob();
    expect(r.stats.totalCreated).toBe(0);
    expect(r.stats.totalUpdated).toBe(1);
    expect(await ourEvents()).toHaveLength(before.length);
  });

  it('BiletFeed iç etkinliği: dış kopya oluşturulmaz, iç kayıt değiştirilmez', async () => {
    vi.stubEnv('DISCOVERY_IMPORT_MODE', 'import');
    const sample = (await ourEvents())[0]!;
    const internal = await db.event.create({
      data: {
        slug: `${tag}-ic-etkinlik`,
        title: `${tag} İç Festival`,
        description: 'BiletFeed iç etkinlik',
        organizerId: sample.organizerId,
        cityId: sample.cityId,
        categoryId: sample.categoryId,
        venueId: sample.venueId,
        coverImage: 'https://example.test/ic.jpg',
        startDate: future(20, 17),
        endDate: future(20, 21),
        status: 'published',
        listingType: 'internal'
      }
    });
    adapterState.result = () =>
      result([raw({ externalId: `${tag}-dup`, title: `${tag} İç Festival`, startDate: future(20, 17) })]);
    const r = await runJob();
    const run = await db.scrapeRun.findUnique({ where: { id: r.runId } });
    expect((run!.platformStats as Record<string, any>)._discovery.plan.skip_internal_duplicate).toBe(1);
    const after = await db.event.findUnique({ where: { id: internal.id } });
    expect(after!.updatedAt.getTime()).toBe(internal.updatedAt.getTime());
    expect(after!.listingType).toBe('internal');
    expect(await db.event.count({ where: { externalEventId: `${tag}-dup` } })).toBe(0);
  });

  it('güncellik (apply): eksik taramada yayındaki dış etkinlik taslağa alınmaz', async () => {
    vi.stubEnv('DISCOVERY_IMPORT_MODE', 'import');
    vi.stubEnv('DISCOVERY_FRESHNESS_MODE', 'apply');
    const old = new Date(Date.now() - 10 * DAY);
    await db.event.updateMany({
      where: { venue: { name: `${tag} Sahne` }, listingType: 'external' },
      data: { status: 'published', lastScrapedAt: old }
    });
    adapterState.result = () => result([], false); // kaynakta görünmüyor ama tarama eksik
    for (let i = 0; i < 3; i++) await runJob();
    const evs = await db.event.findMany({ where: { venue: { name: `${tag} Sahne` }, listingType: 'external' } });
    expect(evs.length).toBeGreaterThan(0);
    expect(evs.every((e) => e.status === 'published')).toBe(true);
  });

  it('ücretsiz + linksiz etkinlik: bilet tipi açılmaz, link uydurulmaz; devam eden sergi kabul edilir', async () => {
    vi.stubEnv('DISCOVERY_IMPORT_MODE', 'import');
    const started = new Date(Date.now() - 60 * DAY);
    adapterState.result = () =>
      result([
        raw({
          externalId: `${tag}-sergi`,
          title: `${tag} Uzun Sergi`,
          startDate: started,
          endDate: new Date(Date.now() + 30 * DAY),
          ticketUrl: null,
          isFree: true,
          price: 0,
          tags: ['ucretsiz']
        })
      ]);
    const r = await runJob();
    expect(r.stats.totalCreated).toBe(1);
    const ev = await db.event.findFirst({ where: { externalEventId: `${tag}-sergi` }, include: { ticketTypes: true } });
    expect(ev).not.toBeNull();
    expect(ev!.externalUrl).toBeNull();
    expect(ev!.isFree).toBe(true);
    expect(ev!.ticketTypes).toHaveLength(0);
    expect(ev!.startDate.getTime()).toBeLessThan(Date.now());
  });

  it('kullanıcı yayın onayı yoksa import modunda bile yazılmaz', async () => {
    vi.stubEnv('DISCOVERY_IMPORT_MODE', 'import');
    approval.approved = false;
    try {
      adapterState.result = () => result([raw({ externalId: `${tag}-onaysiz`, title: `${tag} Onaysız`, startDate: future(25, 17) })]);
      const r = await runJob();
      const run = await db.scrapeRun.findUnique({ where: { id: r.runId } });
      expect((run!.platformStats as Record<string, any>)._discovery.approvalBlocked).toBe(1);
      expect(await db.event.count({ where: { externalEventId: `${tag}-onaysiz` } })).toBe(0);
    } finally {
      approval.approved = true;
    }
  });

  it('izinsiz kaynak env listesinde olsa da çalışmaz', async () => {
    vi.stubEnv('DISCOVERY_IMPORT_MODE', 'fetch_only');
    vi.stubEnv('DISCOVERY_SOURCES_ENABLED', 'izmir-acik-veri,bubilet,passo,biletino');
    const { getSourceById, sourceGate } = await import('@/lib/discovery/sources');
    expect(sourceGate(getSourceById('bubilet')!).runnable).toBe(false);
    expect(sourceGate(getSourceById('izmir-acik-veri')!).runnable).toBe(true);
    vi.stubEnv('DISCOVERY_SOURCES_ENABLED', 'izmir-acik-veri');
  });

  it('finansal tablolara (sipariş, kalem, bilet tipi, iade, mutabakat) dokunulmadı', async () => {
    expect(await financialCounts()).toEqual(financialBefore);
  });
});
