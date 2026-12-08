/**
 * Feed haber kaynakları: kayıt + admin geçersiz kılmaları + istatistik (GÖREV 07).
 *
 * Geçersiz kılmalar ve çalışma durumu mevcut `feed_discovery_sources`
 * tablosunda (metadata.registryId) tutulur — migration gerekmez.
 * Her değişiklik `metadata.history` içinde (son 30) admin kimliğiyle saklanır.
 */
import { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { isPrivateHostname } from '@/lib/security/safe-url';
import {
  applyOverride,
  NEWS_LICENSES,
  NEWS_RIGHTS,
  NEWS_SOURCE_REGISTRY,
  type NewsRight,
  type EffectiveNewsSource,
  type NewsLicense,
  type NewsSourceDefinition,
  type NewsSourceOverride
} from '@/lib/feed/news-sources';

type SourceRowMeta = NewsSourceOverride & {
  registryId?: string;
  custom?: { name: string; url: string; lang: 'tr' | 'en'; categories: string[] };
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastError?: string;
  lastFetchCount?: number;
  history?: Array<{ at: string; by: string; change: Record<string, unknown> }>;
};

export type NewsSourceRuntime = EffectiveNewsSource & {
  rowId: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  lastFetchCount: number | null;
  history: SourceRowMeta['history'];
};

function readMeta(value: Prisma.JsonValue): SourceRowMeta {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as SourceRowMeta) : {};
}

const ELEVATED: NewsLicense[] = ['licensed', 'press_release', 'facts_only'];

async function loadRows() {
  return prisma.feedDiscoverySource.findMany({ orderBy: { createdAt: 'asc' } });
}

export async function loadNewsSources(): Promise<NewsSourceRuntime[]> {
  await ensureDbConnection();
  const rows = await loadRows().catch(() => []);
  const byRegistry = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const meta = readMeta(row.metadata);
    if (meta.registryId) byRegistry.set(meta.registryId, row);
  }

  const defs: NewsSourceDefinition[] = [...NEWS_SOURCE_REGISTRY];
  for (const row of rows) {
    const meta = readMeta(row.metadata);
    if (meta.registryId?.startsWith('custom:') && meta.custom) {
      defs.push({
        id: meta.registryId,
        name: meta.custom.name,
        url: meta.custom.url,
        kind: 'rss',
        lang: meta.custom.lang,
        license: 'unverified',
        active: false,
        categories: meta.custom.categories,
        note: 'Admin tarafından eklendi; izin değerlendirilmeden çalıştırılmaz.'
      });
    }
  }

  return defs.map((def) => {
    const row = byRegistry.get(def.id) ?? null;
    const meta = row ? readMeta(row.metadata) : null;
    const hasOverride = Boolean(meta && (meta.license || meta.active !== undefined || meta.note || meta.rights));
    const eff = applyOverride(
      def,
      hasOverride && meta ? { ...meta, active: meta.active !== undefined ? row?.isActive : undefined } : null
    );
    return {
      ...eff,
      rowId: row?.id ?? null,
      lastSuccessAt: meta?.lastSuccessAt ?? null,
      lastFailureAt: meta?.lastFailureAt ?? null,
      lastError: meta?.lastError ?? null,
      lastFetchCount: meta?.lastFetchCount ?? null,
      history: meta?.history ?? []
    };
  });
}

async function upsertRow(
  source: { id: string; name: string; url: string; kind: string },
  update: (meta: SourceRowMeta) => { meta: SourceRowMeta; isActive: boolean; lastFetchedAt?: Date }
) {
  const rows = await loadRows();
  const row = rows.find((r) => readMeta(r.metadata).registryId === source.id);
  const current = row ? readMeta(row.metadata) : { registryId: source.id };
  const next = update(current);
  const data = {
    name: source.name,
    url: source.url,
    sourceType: source.kind,
    isActive: next.isActive,
    metadata: { ...next.meta, registryId: source.id } as Prisma.InputJsonValue,
    ...(next.lastFetchedAt ? { lastFetchedAt: next.lastFetchedAt } : {})
  };
  if (row) await prisma.feedDiscoverySource.update({ where: { id: row.id }, data });
  else await prisma.feedDiscoverySource.create({ data });
}

export type NewsSourcePatch = {
  active?: boolean;
  license?: NewsLicense;
  note?: string;
  /** Tek tek kullanım hakları (GÖREV 07.1). Bir hakkı AÇMAK gerekçe notu ister. */
  rights?: Partial<Record<NewsRight, boolean>> & { retentionDays?: number | null };
};

/**
 * Admin değişikliği. İzin sınıfını yükseltmek (lisanslı/bülten/olgu) bir
 * gerekçe notu ister (sözleşme referansı, ToS değerlendirmesi vb.).
 */
export async function updateNewsSource(id: string, patch: NewsSourcePatch, actorUid: string): Promise<NewsSourceRuntime> {
  if (!actorUid) throw new Error('Admin kimliği gerekli');
  const sources = await loadNewsSources();
  const source = sources.find((s) => s.id === id);
  if (!source) throw new Error('Kaynak bulunamadı');
  if (patch.license && !NEWS_LICENSES.includes(patch.license)) throw new Error('Geçersiz izin sınıfı');
  if (patch.license === 'owned' && source.kind !== 'internal') {
    throw new Error('Harici kaynak "BiletFeed içeriği" olarak işaretlenemez');
  }
  if (patch.license && ELEVATED.includes(patch.license) && patch.license !== source.license) {
    if (!patch.note || patch.note.trim().length < 15) {
      throw new Error('İzin sınıfını yükseltmek için gerekçe notu gerekli (en az 15 karakter: sözleşme/ToS referansı)');
    }
  }
  const nextLicense = patch.license ?? source.license;
  if (patch.active === true && nextLicense === 'not_permitted') {
    throw new Error('İzin yok olarak işaretli kaynak etkinleştirilemez');
  }
  let nextRights: SourceRowMeta['rights'] | undefined;
  if (patch.rights) {
    if (nextLicense === 'not_permitted' || nextLicense === 'owned') {
      throw new Error('Bu izin sınıfında haklar tek tek değiştirilemez');
    }
    const granting = NEWS_RIGHTS.filter((k) => patch.rights?.[k] === true && source.rights[k] !== true);
    if (granting.length && (!patch.note || patch.note.trim().length < 15)) {
      throw new Error('Bir kullanım hakkını açmak için gerekçe notu gerekli (en az 15 karakter: sözleşme/ToS referansı)');
    }
    if (nextLicense === 'unverified' && granting.some((k) => k === 'publish' || k === 'imageUse' || k === 'autoFetch')) {
      throw new Error('Doğrulanmamış kaynağa otomatik erişim, görsel veya yayın hakkı verilemez — önce izin sınıfını belirleyin');
    }
    const prev = source.rights;
    nextRights = { ...Object.fromEntries(NEWS_RIGHTS.map((k) => [k, prev[k]])), retentionDays: prev.retentionDays };
    for (const k of NEWS_RIGHTS) if (typeof patch.rights[k] === 'boolean') nextRights[k] = patch.rights[k];
    if (patch.rights.retentionDays !== undefined) nextRights.retentionDays = patch.rights.retentionDays;
  }
  // İzin sınıfı DÜŞÜRÜLÜRSE (ör. not_permitted/unverified) önceki açık haklar geçerliliğini yitirir.
  const downgraded = Boolean(patch.license && patch.license !== source.license && !ELEVATED.includes(patch.license));

  const at = new Date().toISOString();
  await upsertRow(source, (meta) => ({
    isActive: patch.active ?? source.active,
    meta: {
      ...meta,
      ...(patch.license ? { license: patch.license } : {}),
      ...(nextRights ? { rights: nextRights } : downgraded ? { rights: undefined } : {}),
      ...(patch.note !== undefined ? { note: patch.note.trim() } : {}),
      ...(patch.active !== undefined ? { active: patch.active } : { active: meta.active ?? source.active }),
      changedBy: actorUid,
      changedAt: at,
      history: [{ at, by: actorUid, change: { ...patch } }, ...(meta.history ?? [])].slice(0, 30)
    }
  }));
  const after = (await loadNewsSources()).find((s) => s.id === id);
  if (!after) throw new Error('Kaynak bulunamadı');
  return after;
}

export async function addCustomNewsSource(
  input: { name: string; url: string; lang: 'tr' | 'en'; categories: string[] },
  actorUid: string
): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    throw new Error('Geçersiz URL');
  }
  if (parsed.protocol !== 'https:') throw new Error('Yalnızca https kaynak eklenebilir');
  if (parsed.username || parsed.password) throw new Error('Kimlik bilgisi içeren adres eklenemez');
  if (isPrivateHostname(parsed.hostname) || /^\d+\.\d+\.\d+\.\d+$/.test(parsed.hostname) || parsed.hostname.includes(':')) {
    throw new Error('İç ağ / IP adresi kaynak olarak eklenemez');
  }
  if (parsed.port && parsed.port !== '443') throw new Error('Standart dışı port kabul edilmez');
  const id = `custom:${parsed.hostname.replace(/^www\./, '')}${parsed.pathname.replace(/\/+$/, '')}`.slice(0, 120);
  const existing = (await loadNewsSources()).find((s) => s.id === id || s.url === input.url);
  if (existing) throw new Error('Bu kaynak zaten kayıtlı');
  const at = new Date().toISOString();
  await prisma.feedDiscoverySource.create({
    data: {
      name: input.name.trim(),
      url: input.url.trim(),
      sourceType: 'rss',
      isActive: false,
      metadata: {
        registryId: id,
        custom: { name: input.name.trim(), url: input.url.trim(), lang: input.lang, categories: input.categories },
        license: 'unverified',
        active: false,
        changedBy: actorUid,
        changedAt: at,
        history: [{ at, by: actorUid, change: { created: true } }]
      } as Prisma.InputJsonValue
    }
  });
  return id;
}

/** Çalışma sonucu (son başarı/hata, çekilen sayı). Operasyonel kayıttır. */
export async function recordNewsSourceRun(
  source: { id: string; name: string; url: string; kind: string; active: boolean },
  result: { ok: boolean; fetched: number; error?: string }
): Promise<void> {
  const at = new Date();
  await upsertRow(source, (meta) => ({
    isActive: source.active,
    lastFetchedAt: at,
    meta: {
      ...meta,
      ...(result.ok
        ? { lastSuccessAt: at.toISOString(), lastFetchCount: result.fetched }
        : { lastFailureAt: at.toISOString(), lastError: (result.error ?? 'Hata').slice(0, 300) })
    }
  })).catch(() => undefined);
}

export type NewsSourceStats = {
  collected: number;
  rejected: number;
  duplicates: number;
  failed: number;
  drafts: number;
  published: number;
  avgCostUsd: number | null;
};

/** Son N gün kaynak bazında hat istatistikleri (kuyruk + yayın). */
export async function getNewsSourceStats(
  sources: Array<Pick<EffectiveNewsSource, 'id' | 'name'>>,
  days = 30
): Promise<Record<string, NewsSourceStats>> {
  await ensureDbConnection();
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await prisma.$queryRaw<
    Array<{ key: string | null; status: string; n: number; avg_cost: number | null; published: number }>
  >`
    SELECT COALESCE(q.ai_analysis->>'sourceId', q.source_name) AS key,
           q.status::text AS status,
           COUNT(*)::int AS n,
           AVG(NULLIF(q.ai_analysis->'cost'->>'costMicroUsd', '')::numeric)::float AS avg_cost,
           COUNT(*) FILTER (WHERE p.status = 'published' AND p.deleted_at IS NULL)::int AS published
      FROM feed_editorial_queue q
      LEFT JOIN feed_posts p ON p.id = q.post_id
     WHERE q.created_at >= ${since}
     GROUP BY 1, 2`;

  const out: Record<string, NewsSourceStats> = {};
  const costSums: Record<string, { sum: number; n: number }> = {};
  const resolveId = (key: string | null): string | null => {
    if (!key) return null;
    const byId = sources.find((s) => s.id === key);
    if (byId) return byId.id;
    const lower = key.toLocaleLowerCase('tr-TR');
    return sources.find((s) => s.name.toLocaleLowerCase('tr-TR') === lower)?.id ?? null;
  };
  for (const row of rows) {
    const id = resolveId(row.key) ?? 'diger';
    const s = (out[id] ??= { collected: 0, rejected: 0, duplicates: 0, failed: 0, drafts: 0, published: 0, avgCostUsd: null });
    s.collected += row.n;
    if (row.status === 'rejected') s.rejected += row.n;
    if (row.status === 'duplicate') s.duplicates += row.n;
    if (row.status === 'failed') s.failed += row.n;
    if (row.status === 'completed') s.drafts += row.n;
    s.published += row.published;
    if (row.avg_cost != null) {
      const c = (costSums[id] ??= { sum: 0, n: 0 });
      c.sum += row.avg_cost * row.n;
      c.n += row.n;
    }
  }
  for (const [id, c] of Object.entries(costSums)) {
    if (out[id] && c.n > 0) out[id].avgCostUsd = c.sum / c.n / 1_000_000;
  }
  return out;
}

/** Kaynağın son hataları (kuyruktaki failed/rejected kayıtlar). */
export async function listNewsSourceErrors(source: Pick<EffectiveNewsSource, 'id' | 'name'>, limit = 20) {
  await ensureDbConnection();
  return prisma.feedEditorialQueue.findMany({
    where: {
      status: { in: ['failed', 'rejected'] },
      OR: [{ aiAnalysis: { path: ['sourceId'], equals: source.id } }, { sourceName: source.name }]
    },
    select: { id: true, sourceTitle: true, sourceUrl: true, status: true, errorMessage: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: limit
  });
}
