import { notEndedWhere } from '@/lib/discovery/event-timing';
import type { EventStatus, ExternalPlatform, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { TURKEY_PROVINCES, type TurkeyRegion } from '@/lib/discovery/provinces';
import {
  SOURCE_REGISTRY,
  sourceBadges,
  sourceGate,
  type SourceBadge,
  type SourceDefinition,
  type SourceRunReport
} from '@/lib/discovery/sources';
import { effectiveFreshnessMode, getImportMode } from '@/lib/discovery/freshness';

/**
 * Admin raporları (GÖREV 06.2): Etkinlik Kaynak Kontrol Merkezi ve
 * il × kategori × platform kapsama raporu. Salt okunur; ziyaretçi isteğinde
 * kaynaklara gidilmez, yalnızca veritabanı okunur.
 */

function isMissingTable(e: unknown): boolean {
  return !!e && typeof e === 'object' && 'code' in e && (e as { code?: string }).code === 'P2021';
}

interface DiscoveryBlob {
  mode?: string;
  sources?: SourceRunReport[];
  validation?: { checked: number; valid: number; rejected: number; byCode: Record<string, number> };
  plan?: Record<string, number>;
  review?: Record<string, number>;
  freshness?: { mode: string; staleCandidates: number; drafted: number };
}

export interface SourceControlCenter {
  importMode: string;
  freshnessMode: string;
  sources: Array<{
    id: string;
    label: string;
    status: string;
    permission: string;
    method: string;
    runnable: boolean;
    gateReason: string;
    adapterFile: string | null;
    termsSummary: string;
    termsUrl: string | null;
    issues: readonly string[];
    recommendation: string;
    fieldCoverage: readonly string[];
    updateMechanism: string;
    limits: { budgetMs: number; maxRequests: number; maxRecords: number; requestTimeoutMs: number };
    lastReport: (SourceRunReport & { runId: string }) | null;
    lastSuccessAt: string | null;
    lastFailureAt: string | null;
    publishedUpcoming: number;
    kind: SourceDefinition['kind'];
    legal: SourceDefinition['legal'];
    publishAllowed: boolean;
    userApproved: boolean;
    userApprovalNote: string | null;
    credentialsEnv: string | null;
    badges: SourceBadge[];
    openReviewCount: number;
  }>;
  totals: {
    sources: number;
    runnable: number;
    failedLastRun: number;
    lastRunAt: string | null;
    lastRunDurationMs: number | null;
    lastRunStatus: string | null;
    fetched: number;
    accepted: number;
    rejected: number;
    created: number;
    updated: number;
    duplicates: number;
    locationUnknown: number;
    pastEvents: number;
    invalidPrice: number;
    invalidLink: number;
    staleCandidates: number;
    staleOver3Days: number;
  };
  recentRuns: Array<{
    id: string;
    status: string;
    startedAt: string;
    finishedAt: string | null;
    mode: string | null;
    totalFetched: number;
    totalCreated: number;
    totalUpdated: number;
    totalSkipped: number;
  }>;
  review: { available: boolean; open: Record<string, number> };
}

export async function getSourceControlCenter(now = new Date()): Promise<SourceControlCenter> {
  const runs = await prisma.scrapeRun.findMany({
    orderBy: { startedAt: 'desc' },
    take: 30,
    select: {
      id: true,
      status: true,
      startedAt: true,
      finishedAt: true,
      totalFetched: true,
      totalCreated: true,
      totalUpdated: true,
      totalSkipped: true,
      totalDeduped: true,
      platformStats: true
    }
  });

  const blobOf = (r: (typeof runs)[number]) =>
    ((r.platformStats as { _discovery?: DiscoveryBlob } | null)?._discovery ?? null);

  const lastFinished = runs.find((r) => r.finishedAt);
  const lastBlob = lastFinished ? blobOf(lastFinished) : null;

  const upcomingByPlatform = await prisma.event.groupBy({
    by: ['externalPlatform'],
    where: { listingType: 'external', status: 'published', deletedAt: null, ...notEndedWhere(now) },
    _count: { _all: true }
  });
  const upcomingMap = new Map(upcomingByPlatform.map((g) => [g.externalPlatform, g._count._all]));

  const [pastPublished, staleOver3Days] = await Promise.all([
    prisma.event.count({
      where: { listingType: 'external', status: 'published', deletedAt: null, endDate: { lt: now } }
    }),
    prisma.event.count({
      where: {
        listingType: 'external',
        status: 'published',
        deletedAt: null,
        AND: [notEndedWhere(now)],
        OR: [{ lastScrapedAt: null }, { lastScrapedAt: { lt: new Date(now.getTime() - 3 * 86400_000) } }]
      }
    })
  ]);

  // Kaynak başına açık inceleme sayısı (tablo yoksa 0)
  const openBySource = new Map<string, number>();
  try {
    const g = await prisma.discoveryReviewItem.groupBy({ by: ['sourceId'], where: { status: 'open' }, _count: { _all: true } });
    for (const r of g) openBySource.set(r.sourceId, r._count._all);
  } catch {
    /* tablo henüz yok */
  }

  const sources = SOURCE_REGISTRY.map((def) => {
    const gate = sourceGate(def);
    let lastReport: (SourceRunReport & { runId: string }) | null = null;
    let lastSuccessAt: string | null = null;
    let lastFailureAt: string | null = null;
    for (const r of runs) {
      const rep = blobOf(r)?.sources?.find((s) => s.sourceId === def.id);
      if (!rep) continue;
      if (!lastReport) lastReport = { ...rep, runId: r.id };
      if (!lastSuccessAt && rep.outcome === 'success') lastSuccessAt = (r.finishedAt ?? r.startedAt).toISOString();
      if (!lastFailureAt && ['failed', 'timeout', 'blocked', 'partial'].includes(rep.outcome)) {
        lastFailureAt = (r.finishedAt ?? r.startedAt).toISOString();
      }
    }
    return {
      id: def.id,
      label: def.label,
      status: def.status,
      permission: def.permission,
      method: def.method,
      runnable: gate.runnable,
      gateReason: gate.reason,
      adapterFile: def.adapterFile,
      termsSummary: def.termsSummary,
      termsUrl: def.termsUrl,
      issues: def.issues,
      recommendation: def.recommendation,
      fieldCoverage: def.fieldCoverage,
      updateMechanism: def.updateMechanism,
      limits: {
        budgetMs: def.limits.budgetMs,
        maxRequests: def.limits.maxRequests,
        maxRecords: def.limits.maxRecords,
        requestTimeoutMs: def.limits.requestTimeoutMs
      },
      lastReport,
      lastSuccessAt,
      lastFailureAt,
      kind: def.kind,
      legal: def.legal,
      publishAllowed: def.publishAllowed,
      userApproved: def.userApproval.approved,
      userApprovalNote: def.userApproval.note,
      credentialsEnv: def.credentialsEnv ?? null,
      badges: sourceBadges(def, { lastOutcome: lastReport?.outcome ?? null, openReviewCount: openBySource.get(def.id) ?? 0 }),
      openReviewCount: openBySource.get(def.id) ?? 0,
      publishedUpcoming: def.platform ? upcomingMap.get(def.platform as ExternalPlatform) ?? 0 : 0
    };
  });

  let reviewAvailable = true;
  const open: Record<string, number> = {};
  try {
    const grouped = await prisma.discoveryReviewItem.groupBy({
      by: ['reason'],
      where: { status: 'open' },
      _count: { _all: true }
    });
    for (const g of grouped) open[g.reason] = g._count._all;
  } catch (e) {
    if (!isMissingTable(e)) throw e;
    reviewAvailable = false;
  }

  const byCode = lastBlob?.validation?.byCode ?? {};
  return {
    importMode: getImportMode(),
    freshnessMode: effectiveFreshnessMode(),
    sources,
    totals: {
      sources: SOURCE_REGISTRY.length,
      runnable: sources.filter((s) => s.runnable).length,
      failedLastRun: (lastBlob?.sources ?? []).filter((s) => ['failed', 'timeout', 'blocked'].includes(s.outcome)).length,
      lastRunAt: lastFinished?.startedAt.toISOString() ?? null,
      lastRunDurationMs:
        lastFinished?.finishedAt ? lastFinished.finishedAt.getTime() - lastFinished.startedAt.getTime() : null,
      lastRunStatus: lastFinished?.status ?? null,
      fetched: lastFinished?.totalFetched ?? 0,
      accepted: lastBlob?.validation?.valid ?? 0,
      rejected: lastBlob?.validation?.rejected ?? 0,
      created: lastFinished?.totalCreated ?? 0,
      updated: lastFinished?.totalUpdated ?? 0,
      duplicates: lastFinished?.totalDeduped ?? 0,
      locationUnknown: (byCode.location_unverified ?? 0) + (byCode.city_unknown ?? 0),
      pastEvents: pastPublished,
      invalidPrice: byCode.price_invalid ?? 0,
      invalidLink: (byCode.url_invalid ?? 0) + (byCode.url_foreign_domain ?? 0),
      staleCandidates: lastBlob?.freshness?.staleCandidates ?? 0,
      staleOver3Days
    },
    recentRuns: runs.slice(0, 10).map((r) => ({
      id: r.id,
      status: r.status,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      mode: blobOf(r)?.mode ?? null,
      totalFetched: r.totalFetched,
      totalCreated: r.totalCreated,
      totalUpdated: r.totalUpdated,
      totalSkipped: r.totalSkipped
    })),
    review: { available: reviewAvailable, open }
  };
}

// ─── İnceleme kuyruğu ────────────────────────────────────────────────────────

export async function listOpenReviewItems(limit = 100) {
  try {
    const items = await prisma.discoveryReviewItem.findMany({
      where: { status: 'open' },
      orderBy: [{ updatedAt: 'desc' }],
      take: limit
    });
    return { available: true as const, items };
  } catch (e) {
    if (!isMissingTable(e)) throw e;
    return { available: false as const, items: [] };
  }
}

// ─── Kapsama raporu ──────────────────────────────────────────────────────────

export interface CoverageFilters {
  province?: string;
  region?: TurkeyRegion | string;
  district?: string;
  category?: string;
  platform?: ExternalPlatform | 'internal' | string;
  from?: Date;
  to?: Date;
  status?: 'published' | 'pending' | 'all';
}

export interface CoverageRow {
  slug: string;
  name: string;
  region: string;
  plate: number;
  verifiedUpcoming: number;
  published: number;
  pendingReview: number;
  multiSource: number;
  staleOver3Days: number;
  byCategory: Record<string, number>;
  byPlatform: Record<string, number>;
  hasData: boolean;
}

export interface CoverageReport {
  rows: CoverageRow[];
  categories: Array<{ slug: string; name: string }>;
  platforms: string[];
  totals: {
    provincesWithData: number;
    provincesWithoutData: number;
    verifiedUpcoming: number;
    locationUnknownOpen: number;
  };
  multiSourceAvailable: boolean;
}

export async function getCoverageReport(filters: CoverageFilters = {}, now = new Date()): Promise<CoverageReport> {
  const from = filters.from ?? now;
  const status: EventStatus[] =
    filters.status === 'pending' ? ['pending'] : filters.status === 'all' ? ['published', 'pending'] : ['published'];

  const provinces = TURKEY_PROVINCES.filter(
    (p) => (!filters.province || p.slug === filters.province) && (!filters.region || p.region === filters.region)
  );
  const provinceSlugs = provinces.map((p) => p.slug);

  const where: Prisma.EventWhereInput = {
    deletedAt: null,
    status: { in: status },
    startDate: { gte: from, ...(filters.to ? { lte: filters.to } : {}) },
    city: { slug: { in: provinceSlugs } },
    ...(filters.category ? { category: { slug: filters.category } } : {}),
    ...(filters.platform === 'internal'
      ? { listingType: 'internal' }
      : filters.platform
        ? { externalPlatform: filters.platform as ExternalPlatform }
        : {}),
    ...(filters.district?.trim()
      ? { venue: { address: { contains: filters.district.trim(), mode: 'insensitive' } } }
      : {})
  };

  const [cities, categories, grouped] = await Promise.all([
    prisma.city.findMany({ where: { slug: { in: provinceSlugs } }, select: { id: true, slug: true } }),
    prisma.category.findMany({ where: { deletedAt: null }, select: { id: true, slug: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.event.groupBy({
      by: ['cityId', 'categoryId', 'externalPlatform', 'listingType', 'status'],
      where,
      _count: { _all: true }
    })
  ]);

  const citySlugById = new Map(cities.map((c) => [c.id, c.slug]));
  const catSlugById = new Map(categories.map((c) => [c.id, c.slug]));

  const rows = new Map<string, CoverageRow>(
    provinces.map((p) => [
      p.slug,
      {
        slug: p.slug,
        name: p.name,
        region: p.region,
        plate: p.plate,
        verifiedUpcoming: 0,
        published: 0,
        pendingReview: 0,
        multiSource: 0,
        staleOver3Days: 0,
        byCategory: {},
        byPlatform: {},
        hasData: false
      }
    ])
  );

  const platforms = new Set<string>();
  for (const g of grouped) {
    const slug = citySlugById.get(g.cityId);
    const row = slug ? rows.get(slug) : undefined;
    if (!row) continue;
    const n = g._count._all;
    if (g.status === 'published') {
      row.published += n;
      row.verifiedUpcoming += n;
    } else if (g.status === 'pending') {
      row.pendingReview += n;
    }
    const cat = (g.categoryId && catSlugById.get(g.categoryId)) || 'diger';
    row.byCategory[cat] = (row.byCategory[cat] ?? 0) + n;
    const plat = g.listingType === 'internal' ? 'BiletFeed' : g.externalPlatform ?? 'Diğer';
    platforms.add(plat);
    row.byPlatform[plat] = (row.byPlatform[plat] ?? 0) + n;
    row.hasData = true;
  }

  // Güncellik: 3 günden uzun süredir kaynakta görülmeyen yayındaki dış etkinlik
  const stale = await prisma.event.groupBy({
    by: ['cityId'],
    where: {
      ...where,
      status: 'published',
      listingType: 'external',
      OR: [{ lastScrapedAt: null }, { lastScrapedAt: { lt: new Date(now.getTime() - 3 * 86400_000) } }]
    },
    _count: { _all: true }
  });
  for (const g of stale) {
    const slug = citySlugById.get(g.cityId);
    const row = slug ? rows.get(slug) : undefined;
    if (row) row.staleOver3Days = g._count._all;
  }

  // Çok kaynaklı etkinlikler (2+ aktif kaynak)
  let multiSourceAvailable = true;
  try {
    const multi = await prisma.$queryRaw<Array<{ city_id: string; n: bigint }>>`
      SELECT e.city_id, COUNT(*)::bigint AS n
      FROM events e
      WHERE e.deleted_at IS NULL
        AND e.start_date >= ${from}
        AND (SELECT COUNT(*) FROM event_external_sources s WHERE s.event_id = e.id AND s.status = 'active') >= 2
      GROUP BY e.city_id`;
    for (const m of multi) {
      const slug = citySlugById.get(m.city_id);
      const row = slug ? rows.get(slug) : undefined;
      if (row) row.multiSource = Number(m.n);
    }
  } catch {
    multiSourceAvailable = false;
  }

  let locationUnknownOpen = 0;
  try {
    locationUnknownOpen = await prisma.discoveryReviewItem.count({
      where: { status: 'open', reason: { in: ['location_unknown', 'location_conflict'] } }
    });
  } catch (e) {
    if (!isMissingTable(e)) throw e;
  }

  const list = [...rows.values()].sort((a, b) => a.plate - b.plate);
  return {
    rows: list,
    categories: categories.map(({ slug, name }) => ({ slug, name })),
    platforms: [...platforms].sort(),
    totals: {
      provincesWithData: list.filter((r) => r.hasData).length,
      provincesWithoutData: list.filter((r) => !r.hasData).length,
      verifiedUpcoming: list.reduce((s, r) => s + r.verifiedUpcoming, 0),
      locationUnknownOpen
    },
    multiSourceAvailable
  };
}
