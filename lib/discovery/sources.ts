import type { ExternalPlatform } from '@prisma/client';
import type { ScraperAdapter, ScraperResult } from '@/lib/scraper/types';
import {
  createSourceContext,
  runWithSourceContext,
  type SourceHttpHealth
} from '@/lib/discovery/http';

/**
 * Etkinlik kaynağı envanteri (GÖREV 06.2).
 *
 * Her kaynak için: teknik durum, izin/lisans durumu, yöntem, izinli alan
 * adları ve çalışma sınırları. İzin durumu `granted` olmayan kaynak yalnızca
 * `DISCOVERY_SOURCES_ENABLED` ile açıkça listelenirse çalışır (production'da
 * izinsiz kaynak varsayılan olarak çalışmaz).
 *
 * Kullanım koşulu özetleri 2026-12 tarihli masa başı araştırmasından
 * (arama motoru alıntıları); canlı sayfalar bu ortamdan erişilemedi —
 * hukuki değerlendirme için yeniden doğrulanmalıdır.
 */

export type SourceStatus =
  | 'ACTIVE'
  | 'INACTIVE'
  | 'BROKEN'
  | 'PERMISSION_REQUIRED'
  | 'API_AVAILABLE'
  | 'CONFIGURATION_REQUIRED'
  | 'NOT_IMPLEMENTED'
  | 'BLOCKED';

export type PermissionState = 'granted' | 'required' | 'unknown' | 'not_applicable';

export type SourceMethod = 'html_jsonld' | 'internal_api' | 'official_api' | 'open_data' | 'none';

export interface SourceLimits {
  /** Kaynağın toplam süre bütçesi (ms) */
  budgetMs: number;
  requestTimeoutMs: number;
  maxRequests: number;
  maxRetries: number;
  maxListingPages: number;
  maxRecords: number;
  concurrency: number;
}

export interface SourceDefinition {
  id: string;
  label: string;
  platform: ExternalPlatform | null;
  homepage: string;
  /** Kod durumu (izin ayrı alanda) */
  status: SourceStatus;
  permission: PermissionState;
  method: SourceMethod;
  adapterFile: string | null;
  allowedHosts: readonly string[];
  limits: SourceLimits;
  /** Kaynağın sağladığı alanlar */
  fieldCoverage: readonly string[];
  updateMechanism: string;
  termsSummary: string;
  termsUrl: string | null;
  issues: readonly string[];
  recommendation: string;
}

const DEFAULT_LIMITS: SourceLimits = {
  budgetMs: 80_000,
  requestTimeoutMs: 15_000,
  maxRequests: 260,
  maxRetries: 2,
  maxListingPages: 24,
  maxRecords: 400,
  concurrency: 4
};

export const SOURCE_REGISTRY: readonly SourceDefinition[] = [
  {
    id: 'bubilet',
    label: 'Bubilet',
    platform: 'BUBILET',
    homepage: 'https://www.bubilet.com.tr',
    status: 'PERMISSION_REQUIRED',
    permission: 'required',
    method: 'html_jsonld',
    adapterFile: 'lib/scraper/platforms/index.ts (bubiletAdapter) + lib/scraper/detail-page.ts',
    allowedHosts: ['bubilet.com.tr'],
    limits: { ...DEFAULT_LIMITS, budgetMs: 110_000 },
    fieldCoverage: ['başlık', 'tarih/saat', 'mekan', 'adres (JSON-LD)', 'şehir (JSON-LD/URL)', 'fiyat (kısmen)', 'görsel'],
    updateMechanism: 'Günlük cron (18:00 UTC) + admin "Şimdi çek"; liste sayfaları → detay sayfası JSON-LD',
    termsSummary:
      'Kullanım koşulları siteyi izlemek/kopyalamak için robot, örümcek ve otomatik araç kullanımını, üyelik sözleşmesi bot/crawler/scraping ve veri madenciliğini yasaklıyor.',
    termsUrl: 'https://www.bubilet.com.tr/sayfa/kullanim-kosullari',
    issues: [
      'Liste URL şehri yanlış olabiliyor (başlık/JSON-LD ile düzeltiliyor)',
      'Fiyat her sayfada yok → "fiyat bilinmiyor"',
      'Bu ortamdan erişilemedi (ağ politikası) — canlı doğrulama BLOCKED'
    ],
    recommendation: 'Yazılı izin / iş ortaklığı olmadan production\'da çalıştırılmamalı.'
  },
  {
    id: 'passo',
    label: 'Passo',
    platform: 'PASSO',
    homepage: 'https://www.passo.com.tr',
    status: 'PERMISSION_REQUIRED',
    permission: 'required',
    method: 'internal_api',
    adapterFile: 'lib/scraper/platforms/passo.ts',
    allowedHosts: ['passo.com.tr'],
    limits: { ...DEFAULT_LIMITS, budgetMs: 45_000, maxRequests: 10 },
    fieldCoverage: ['başlık', 'tarih/saat', 'mekan', 'şehir (locationId)', 'görsel', 'tür'],
    updateMechanism: 'Günlük cron; ticketingweb.passo.com.tr iç API (resmi/belgelenmiş değil, DevTools ile keşfedilmiş)',
    termsSummary:
      'Üyelik sözleşmesi: Passo\'dan önceden yazılı muvafakat alınmaksızın sitedeki bilgilerin/veritabanının kopyalanması yasak.',
    termsUrl: 'https://www.passo.com.tr/tr/uyeliksozlesmesi',
    issues: [
      'Belgelenmemiş iç API — haber verilmeden değişebilir',
      'Fiyat bilgisi yok → "fiyat bilinmiyor"',
      'Bu ortamdan erişilemedi — canlı doğrulama BLOCKED'
    ],
    recommendation: 'Resmi veri paylaşımı için Passo ile yazılı anlaşma gerekli.'
  },
  {
    id: 'biletino',
    label: 'Biletino',
    platform: 'BILETINO',
    homepage: 'https://biletino.com',
    status: 'PERMISSION_REQUIRED',
    permission: 'required',
    method: 'html_jsonld',
    adapterFile: 'lib/scraper/platforms/index.ts (biletinoAdapter) + lib/scraper/platforms/biletino.ts',
    allowedHosts: ['biletino.com'],
    limits: { ...DEFAULT_LIMITS, budgetMs: 70_000, maxRecords: 100 },
    fieldCoverage: ['başlık', 'tarih/saat', 'mekan', 'şehir (JSON-LD)', 'fiyat (kısmen)', 'görsel'],
    updateMechanism: 'Günlük cron; ürün liste sayfaları → detay sayfası',
    termsSummary:
      'Kullanıcı sözleşmesi görsel/işitsel içerik, dosya ve veritabanlarının kopyalanmasını/işlenmesini kısıtlıyor.',
    termsUrl: 'https://biletino.com/tr/content/terms/',
    issues: ['Bu ortamdan erişilemedi — canlı doğrulama BLOCKED'],
    recommendation: 'İzin gerekli.'
  },
  {
    id: 'biletix',
    label: 'Biletix',
    platform: 'BILETIX',
    homepage: 'https://www.biletix.com',
    status: 'API_AVAILABLE',
    permission: 'required',
    method: 'official_api',
    adapterFile: 'lib/scraper/platforms/biletix.ts (eski HTML adaptörü — kayıtlı değil)',
    allowedHosts: ['biletix.com', 'app.ticketmaster.com'],
    limits: { ...DEFAULT_LIMITS },
    fieldCoverage: [],
    updateMechanism: 'Yok. Önerilen: Ticketmaster Discovery API (affiliate/partner anahtarı ile)',
    termsSummary:
      'Biletix\'in yazılı izni olmadan robot, örümcek veya otomatik araç kullanımı yasak. Ticketmaster affiliate programı (Impact) Türkiye\'yi kapsıyor; Discovery API affiliate\'lere açık.',
    termsUrl: 'https://www.biletix.com/ourpolicies/TURKIYE/en',
    issues: [
      'HTML scraper ToS ve bot koruması nedeniyle kaldırıldı (pasif nedeni)',
      'Discovery API\'nin Biletix etkinliklerini tam döndürdüğü doğrulanmadı'
    ],
    recommendation: 'Affiliate başvurusu + DISCOVERY API anahtarı → resmi adaptör (ayrı iş).'
  },
  {
    id: 'biletimo',
    label: 'Biletimo',
    platform: 'BILETIMO',
    homepage: 'https://biletimo.com',
    status: 'INACTIVE',
    permission: 'unknown',
    method: 'none',
    adapterFile: 'lib/scraper/platforms/index.ts (biletimoAdapter — devre dışı)',
    allowedHosts: ['biletimo.com'],
    limits: { ...DEFAULT_LIMITS },
    fieldCoverage: [],
    updateMechanism: 'Yok',
    termsSummary: 'Bulunamadı.',
    termsUrl: null,
    issues: [
      'Alan adı satışta (HugeDomains) — pasif nedeni',
      'Aktif bir biletleme sitesi doğrulanamadı; "biletimGO" ile karışmış olabilir'
    ],
    recommendation: 'Doğru alan adı teyit edilmeden çalıştırılmamalı.'
  },
  {
    id: 'gecce',
    label: 'Gecce',
    platform: 'GECCE',
    homepage: 'https://gecce.com',
    status: 'NOT_IMPLEMENTED',
    permission: 'not_applicable',
    method: 'none',
    adapterFile: null,
    allowedHosts: ['gecce.com'],
    limits: { ...DEFAULT_LIMITS },
    fieldCoverage: [],
    updateMechanism: 'Yok',
    termsSummary: 'Bilet satış sitesi değil; magazin/haber içeriği (telifli).',
    termsUrl: null,
    issues: ['Adaptör hiç yazılmamış (pasif nedeni); bir bilet kaynağı değil'],
    recommendation: 'Bilet kaynağı olarak kullanılmamalı.'
  },
  {
    id: 'biletinial',
    label: 'Biletinial',
    platform: null,
    homepage: 'https://biletinial.com',
    status: 'NOT_IMPLEMENTED',
    permission: 'required',
    method: 'none',
    adapterFile: null,
    allowedHosts: ['biletinial.com'],
    limits: { ...DEFAULT_LIMITS },
    fieldCoverage: [],
    updateMechanism: 'Yok',
    termsSummary: 'Yalnız kişisel kullanım için kopya hakkı; yazılı izin olmadan içerik değiştirilemez.',
    termsUrl: 'https://biletinial.com/tr-tr/sayfa/sozlesme-ve-politikalar',
    issues: ['ExternalPlatform enum değeri yok (migration gerekir)'],
    recommendation: 'İzin + enum migration sonrası.'
  },
  {
    id: 'bugece',
    label: 'BUGECE',
    platform: null,
    homepage: 'https://bugece.co',
    status: 'NOT_IMPLEMENTED',
    permission: 'required',
    method: 'none',
    adapterFile: null,
    allowedHosts: ['bugece.co'],
    limits: { ...DEFAULT_LIMITS },
    fieldCoverage: [],
    updateMechanism: 'Yok',
    termsSummary: 'Yazılı onay olmadan site içeriği dağıtılamaz/kopyalanamaz.',
    termsUrl: 'https://bugece.co/tr/terms',
    issues: ['ExternalPlatform enum değeri yok'],
    recommendation: 'Gece hayatı/elektronik kapsamı için ortaklık görüşmesi önerilir.'
  },
  {
    id: 'mobilet',
    label: 'Mobilet',
    platform: null,
    homepage: 'https://mobilet.com',
    status: 'NOT_IMPLEMENTED',
    permission: 'unknown',
    method: 'none',
    adapterFile: null,
    allowedHosts: ['mobilet.com'],
    limits: { ...DEFAULT_LIMITS },
    fieldCoverage: [],
    updateMechanism: 'Yok',
    termsSummary: 'Bulunamadı — tüm hakları saklı kabul edilmeli.',
    termsUrl: null,
    issues: ['ExternalPlatform enum değeri yok'],
    recommendation: 'İzin istenmeli.'
  },
  {
    id: 'izmir-acik-veri',
    label: 'İzmir BB Açık Veri (kültür-sanat etkinlikleri)',
    platform: null,
    homepage: 'https://acikveri.bizizmir.com',
    status: 'CONFIGURATION_REQUIRED',
    permission: 'granted',
    method: 'open_data',
    adapterFile: null,
    allowedHosts: ['acikveri.bizizmir.com'],
    limits: { ...DEFAULT_LIMITS },
    fieldCoverage: ['organizatör', 'etkinlik', 'tür', 'mekan', 'fiyat', 'başlangıç'],
    updateMechanism: 'Önerilen: CSV içe aktarma (lisanslı); veri güncelliği doğrulanmalı (son güncelleme 2021 görüldü)',
    termsSummary: 'İzmir BB Açık Veri Lisansı.',
    termsUrl: 'https://acikveri.bizizmir.com/en/license',
    issues: ['Veri güncel olmayabilir', 'Adaptör yok'],
    recommendation: 'Lisanslı tek resmi kaynak adayı; güncellik doğrulanırsa eklenebilir.'
  }
];

export function getSourceById(id: string): SourceDefinition | undefined {
  return SOURCE_REGISTRY.find((s) => s.id === id);
}

export function getSourceByPlatform(platform: ExternalPlatform): SourceDefinition | undefined {
  return SOURCE_REGISTRY.find((s) => s.platform === platform);
}

/** `DISCOVERY_SOURCES_ENABLED=bubilet,passo` — izinsiz kaynağı bilinçli açmak için */
export function explicitlyEnabledSources(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set(
    (env.DISCOVERY_SOURCES_ENABLED ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

export interface SourceGate {
  runnable: boolean;
  reason: string;
}

/** Kaynağın bu ortamda çalışıp çalışmayacağı */
export function sourceGate(def: SourceDefinition, env: NodeJS.ProcessEnv = process.env): SourceGate {
  if (['NOT_IMPLEMENTED', 'INACTIVE', 'BROKEN', 'BLOCKED'].includes(def.status)) {
    return { runnable: false, reason: `Durum: ${def.status}` };
  }
  if (def.status === 'API_AVAILABLE' || def.status === 'CONFIGURATION_REQUIRED') {
    return { runnable: false, reason: 'Resmi API/lisanslı kaynak için adaptör veya yapılandırma yok' };
  }
  if (def.permission === 'granted') return { runnable: true, reason: 'İzinli kaynak' };
  if (explicitlyEnabledSources(env).has(def.id)) {
    return { runnable: true, reason: 'DISCOVERY_SOURCES_ENABLED ile açıkça etkin (izin durumu: ' + def.permission + ')' };
  }
  return { runnable: false, reason: `İzin gerekli (${def.permission}); DISCOVERY_SOURCES_ENABLED listesinde değil` };
}

export type SourceRunOutcome = 'success' | 'partial' | 'failed' | 'skipped' | 'timeout' | 'blocked';

export interface SourceRunReport {
  sourceId: string;
  platform: ExternalPlatform | null;
  outcome: SourceRunOutcome;
  reason: string;
  startedAt: string;
  durationMs: number;
  fetched: number;
  http: SourceHttpHealth;
  completeness: ScraperResult['completeness'] | null;
  errorSample: string[];
}

export interface RunSourcesOptions {
  /** Tüm kaynaklar için toplam üst sınır (ms) */
  totalBudgetMs: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

/**
 * Kaynakları sırayla, birbirinden yalıtılmış çalıştırır. Bir kaynağın hatası,
 * zaman aşımı veya engellenmesi diğerlerini durdurmaz. Her kaynak kendi süre
 * bütçesi, istek sınırı ve izinli alan adlarıyla çalışır.
 */
export async function runSources(
  adapters: readonly ScraperAdapter[],
  options: RunSourcesOptions
): Promise<{ results: ScraperResult[]; reports: SourceRunReport[] }> {
  const now = options.now ?? Date.now;
  const globalDeadline = now() + options.totalBudgetMs;
  const results: ScraperResult[] = [];
  const reports: SourceRunReport[] = [];

  for (const adapter of adapters) {
    const def = getSourceByPlatform(adapter.platform);
    const started = now();
    const base = {
      sourceId: def?.id ?? adapter.platform.toLowerCase(),
      platform: adapter.platform,
      startedAt: new Date(started).toISOString()
    };
    const emptyHttp: SourceHttpHealth = { requests: 0, ok: 0, retries: 0, errors: {} };

    if (!def) {
      reports.push({ ...base, outcome: 'skipped', reason: 'Envanterde tanımsız kaynak', durationMs: 0, fetched: 0, http: emptyHttp, completeness: null, errorSample: [] });
      continue;
    }
    const gate = sourceGate(def, options.env);
    if (!gate.runnable) {
      reports.push({ ...base, outcome: 'skipped', reason: gate.reason, durationMs: 0, fetched: 0, http: emptyHttp, completeness: null, errorSample: [] });
      continue;
    }
    if (options.signal?.aborted || now() >= globalDeadline) {
      reports.push({ ...base, outcome: 'skipped', reason: 'Toplam süre bütçesi doldu / iptal', durationMs: 0, fetched: 0, http: emptyHttp, completeness: null, errorSample: [] });
      continue;
    }

    const ctx = createSourceContext({
      sourceId: def.id,
      allowedHosts: def.allowedHosts,
      deadline: Math.min(globalDeadline, started + def.limits.budgetMs),
      requestTimeoutMs: def.limits.requestTimeoutMs,
      maxRequests: def.limits.maxRequests,
      maxRetries: def.limits.maxRetries,
      signal: options.signal
    });

    let res: ScraperResult;
    try {
      res = await runWithSourceContext(ctx, () => adapter.scrapeNewEvents());
    } catch (e) {
      res = { platform: adapter.platform, events: [], errors: [`${def.id}: ${e instanceof Error ? e.message : String(e)}`] };
    }

    // Kayıt sınırı
    if (res.events.length > def.limits.maxRecords) {
      res = {
        ...res,
        events: res.events.slice(0, def.limits.maxRecords),
        completeness: res.completeness ? { ...res.completeness, truncated: true, complete: false } : undefined
      };
    }

    const http = ctx.health;
    const timedOut = (http.errors.deadline ?? 0) > 0 || (http.errors.timeout ?? 0) > 0 || (http.errors.request_cap ?? 0) > 0;
    const blocked = (http.errors.blocked ?? 0) > 0 && http.ok === 0;
    let outcome: SourceRunOutcome;
    let reason: string;
    if (blocked) {
      outcome = 'blocked';
      reason = 'Kaynak erişimi engelledi (401/403) — aşılmaz';
    } else if (res.events.length === 0 && http.ok === 0) {
      outcome = timedOut ? 'timeout' : 'failed';
      reason = timedOut ? 'Zaman aşımı / bütçe' : 'Kaynaktan veri alınamadı';
    } else if (!res.completeness?.complete || timedOut || (http.errors.rate_limited ?? 0) > 0) {
      outcome = 'partial';
      reason = 'Tarama eksik (sayfa hatası, kesilme, zaman aşımı veya hız sınırı)';
    } else {
      outcome = 'success';
      reason = 'Tam tarama';
    }

    // Eksik tarama "complete" sayılamaz (freshness güvenliği)
    if (outcome !== 'success' && res.completeness) {
      res = { ...res, completeness: { ...res.completeness, complete: false } };
    }

    results.push(res);
    reports.push({
      ...base,
      outcome,
      reason,
      durationMs: now() - started,
      fetched: res.events.length,
      http: { ...http, errors: { ...http.errors } },
      completeness: res.completeness ?? null,
      errorSample: res.errors.slice(0, 8)
    });
  }

  return { results, reports };
}
