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

export type SourceMethod = 'html_jsonld' | 'internal_api' | 'official_api' | 'open_data' | 'internal' | 'none';

/**
 * GÖREV 06.3 — kaynak türü. Bilet platformu (izinsiz tarama adayı) dışındaki
 * türler: resmî açık veri, sözleşmeli/resmî API, organizatör gönderimi,
 * editoryal (admin) giriş.
 */
export type SourceKind = 'OPEN_DATA' | 'PARTNER_API' | 'ORGANIZER_SUBMISSION' | 'MANUAL_EDITORIAL' | 'TICKET_PLATFORM';

export type CommercialUse = 'allowed' | 'not_allowed' | 'contract_required' | 'unknown';
export type ImageRights = 'granted' | 'not_granted' | 'per_item' | 'unknown';
/** Teknik erişim: gerçek kaynağa karşı doğrulandı mı? */
export type TechnicalAccess = 'verified' | 'not_verified' | 'blocked' | 'credentials_required' | 'not_applicable';

/** Hukuki/lisans kaydı — teknik etkinleştirmeden bağımsız */
export interface SourceLegal {
  license: string | null;
  licenseUrl: string | null;
  commercialUse: CommercialUse;
  attributionRequired: boolean;
  /** Kullanıcıya gösterilecek atıf metni (zorunluysa) */
  attributionText: string | null;
  attributionLinks: readonly { label: string; url: string }[];
  imageRights: ImageRights;
  /** Veri saklama / önbellek koşulu */
  retention: string;
  /** Son doğrulama tarihi (YYYY-MM-DD) ve yöntemi */
  verifiedAt: string | null;
  verifiedBy: 'official_page' | 'search_snippet' | null;
}

/** Kullanıcının (proje sahibi) yayın onayı — kodda kayıtlı, commit ile değişir */
export interface SourceApproval {
  approved: boolean;
  approvedAt: string | null;
  note: string;
}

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
  /** Veri kullanım izni (hukuki). `granted` değilse kaynak hiç çalışmaz. */
  permission: PermissionState;
  method: SourceMethod;
  kind: SourceKind;
  legal: SourceLegal;
  technicalAccess: TechnicalAccess;
  /** Gerekli sunucu tarafı kimlik bilgisi (yalnız env adı; değer asla kodda) */
  credentialsEnv: string | null;
  /** Yayınlama yetkisi: kaynaktan gelen kayıt yayına çıkabilir mi */
  publishAllowed: boolean;
  userApproval: SourceApproval;
  /** Kaynağın etkinlik sayfası URL biçimi canlı doğrulandı mı (değilse kullanıcıya link gösterilmez) */
  eventPageVerified: boolean;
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

const NO_APPROVAL: SourceApproval = { approved: false, approvedAt: null, note: 'Kullanıcı yayın onayı yok' };

/** İzinsiz bilet platformları için ortak hukuki kayıt */
function platformLegal(verifiedAt: string | null, by: SourceLegal['verifiedBy'] = 'search_snippet'): SourceLegal {
  return {
    license: null,
    licenseUrl: null,
    commercialUse: 'contract_required',
    attributionRequired: false,
    attributionText: null,
    attributionLinks: [],
    imageRights: 'not_granted',
    retention: 'Sözleşme olmadan veri toplanmaz / saklanmaz',
    verifiedAt,
    verifiedBy: by
  };
}

const PLATFORM_COMMON = {
  kind: 'TICKET_PLATFORM' as const,
  technicalAccess: 'not_verified' as const,
  credentialsEnv: null,
  publishAllowed: false,
  userApproval: NO_APPROVAL,
  eventPageVerified: false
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
    ...PLATFORM_COMMON,
    legal: platformLegal('2026-12-08'),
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
    ...PLATFORM_COMMON,
    legal: platformLegal('2026-12-08'),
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
    ...PLATFORM_COMMON,
    legal: platformLegal('2026-12-08'),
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
    ...PLATFORM_COMMON,
    legal: platformLegal('2026-12-08'),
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
    ...PLATFORM_COMMON,
    legal: platformLegal('2026-12-08'),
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
    ...PLATFORM_COMMON,
    legal: platformLegal('2026-12-08'),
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
    ...PLATFORM_COMMON,
    legal: platformLegal('2026-12-08'),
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
    ...PLATFORM_COMMON,
    legal: platformLegal('2026-12-08'),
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
    ...PLATFORM_COMMON,
    legal: platformLegal('2026-12-08'),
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
    label: 'İzmir BB Açık Veri — Kültür Sanat Etkinlikleri',
    platform: 'IZMIR_ACIK_VERI',
    homepage: 'https://acikveri.bizizmir.com/tr/dataset/kultur-sanat-etkinlikleri',
    status: 'ACTIVE',
    permission: 'granted',
    method: 'open_data',
    kind: 'OPEN_DATA',
    legal: {
      license: 'CC BY 4.0 (İzmir Büyükşehir Belediyesi Açık Veri Lisansı)',
      licenseUrl: 'https://acikveri.bizizmir.com/tr/license',
      commercialUse: 'allowed',
      attributionRequired: true,
      attributionText: 'Etkinlik verileri: İzmir Büyükşehir Belediyesi Açık Veri Portalı — CC BY 4.0. Veriler BiletFeed tarafından biçimlendirilmiştir (HTML temizleme, kısaltma, kategori/il eşlemesi).',
      attributionLinks: [
        { label: 'Veri seti', url: 'https://acikveri.bizizmir.com/tr/dataset/kultur-sanat-etkinlikleri' },
        { label: 'Lisans', url: 'https://acikveri.bizizmir.com/tr/license' }
      ],
      // Lisans "bu site altındaki materyaller" içindir; afişler kultursanat.izmir.bel.tr
      // üzerinde, sanatçı/organizatör hakları olabilir → kopyalanmaz.
      imageRights: 'unknown',
      retention: 'Lisans saklamayı kısıtlamaz; kaynakta kaybolan kayıt güncellik kuralıyla taslağa alınır',
      verifiedAt: '2026-12-08',
      verifiedBy: 'official_page'
    },
    technicalAccess: 'verified',
    credentialsEnv: null,
    publishAllowed: true,
    userApproval: { approved: false, approvedAt: null, note: 'Pilot: production içe aktarma için kullanıcı onayı bekleniyor' },
    eventPageVerified: false,
    adapterFile: 'lib/discovery/adapters/izmir.ts',
    allowedHosts: ['openapi.izmir.bel.tr'],
    limits: { ...DEFAULT_LIMITS, budgetMs: 40_000, requestTimeoutMs: 12_000, maxRequests: 80, maxRecords: 300, concurrency: 2 },
    fieldCoverage: ['başlık', 'tür', 'başlangıç/bitiş', 'seanslar (detay)', 'etkinlik merkezi', 'ücretsiz mi', 'bilet linki (varsa)', 'kısa açıklama'],
    updateMechanism: 'Resmî JSON API: /api/ibb/kultursanat/etkinlikler (güncel liste) + /etkinlik/{id} (detay, seanslar). Portal: günlük güncelleme.',
    termsSummary:
      'Aksi belirtilmedikçe CC BY 4.0: atıf vermek kaydıyla ticari dahil kopyalama/uyarlama serbest; mümkünse lisansa bağlantı. Veri seti sayfasında özel koşul yok (2026-12-08 resmî sayfa okundu).',
    termsUrl: 'https://acikveri.bizizmir.com/tr/license',
    issues: [
      'Liste 2026-12-08 itibarıyla 2 güncel kayıt döndürdü (kapsam küçük)',
      'Detayda bilinmeyen kimlik için 200 + tüm alanlar null döner',
      '"İlçe Çok Amaçlı Salonlar" gibi toplu mekan adları tek mekana/ilçeye atanmaz',
      'Etkinlik sayfası URL biçimi (kultursanat.izmir.bel.tr/Etkinlikler/{slug}) SPA nedeniyle doğrulanamadı',
      'Görsel hakları doğrulanmadı → BiletFeed varsayılan görseli'
    ],
    recommendation: 'İlk izinli pilot. fetch_only ile doğrulandı; production import için kullanıcı onayı + DISCOVERY_SOURCES_ENABLED gerekli.'
  },
  {
    id: 'ticketmaster',
    label: 'Ticketmaster Discovery API (Biletix dahil olabilir)',
    platform: 'TICKETMASTER',
    homepage: 'https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/',
    status: 'CONFIGURATION_REQUIRED',
    permission: 'required',
    method: 'official_api',
    kind: 'PARTNER_API',
    legal: {
      license: 'Ticketmaster API Terms of Use + Affiliate (Impact) sözleşmesi',
      licenseUrl: 'https://developer.ticketmaster.com/support/terms-of-use/',
      commercialUse: 'contract_required',
      attributionRequired: true,
      attributionText: 'Etkinlik verileri Ticketmaster Discovery API aracılığıyla sağlanmaktadır.',
      attributionLinks: [{ label: 'Ticketmaster', url: 'https://www.ticketmaster.com' }],
      imageRights: 'per_item',
      retention: 'Event Content yalnız hizmet için makul süre önbelleklenir; sahibi isterse 24 saat içinde kaldırılır',
      verifiedAt: '2026-12-08',
      verifiedBy: 'official_page'
    },
    technicalAccess: 'credentials_required',
    credentialsEnv: 'TICKETMASTER_API_KEY',
    publishAllowed: false,
    userApproval: { approved: false, approvedAt: null, note: 'Affiliate başvurusu ve API anahtarı bekleniyor' },
    eventPageVerified: false,
    adapterFile: 'lib/discovery/adapters/ticketmaster.ts',
    allowedHosts: ['app.ticketmaster.com'],
    limits: { ...DEFAULT_LIMITS, budgetMs: 60_000, requestTimeoutMs: 15_000, maxRequests: 20, maxRecords: 1000, concurrency: 1 },
    fieldCoverage: ['event id', 'venue id', 'attraction id', 'durum', 'tarih (yerel + saat dilimi)', 'fiyat aralığı + para birimi', 'resmî URL', 'şehir/ülke'],
    updateMechanism: 'events.json?countryCode=TR, sayfalama (size*page<1000), startDateTime…endDateTime penceresi + kaynak kimliğiyle artımlı (API\'de updatedSince yok); kota 5000/gün, 2–5 istek/sn; TICKETMASTER_* ile ayarlanır',
    termsSummary:
      'Affiliate programı Türkiye ve Biletix\'i kapsıyor (resmî sayfa). API koşulları: makul süreden uzun saklama yok, ticari gelir yalnız affiliate sözleşmesiyle, istek üzerine 24 saatte kaldırma.',
    termsUrl: 'https://developer.ticketmaster.com/support/terms-of-use/',
    issues: [
      'API anahtarı yok (TICKETMASTER_API_KEY) → pasif',
      'countryCode=TR kapsamı ve Biletix kaynağı gerçek yanıtla doğrulanmadı',
      'Affiliate (Impact) kabulü olmadan izleme linki üretilmez'
    ],
    recommendation: 'Affiliate başvurusu + anahtar sonrası fetch_only doğrulaması; ardından kullanıcı onayı.'
  },
  {
    id: 'organizator-gonderimi',
    label: 'Organizatör gönderimi (BiletFeed paneli)',
    platform: null,
    homepage: 'https://panel.biletfeed.com',
    status: 'ACTIVE',
    permission: 'granted',
    method: 'internal',
    kind: 'ORGANIZER_SUBMISSION',
    legal: {
      license: 'Organizatör sözleşmesi (içerik ve görsel sorumluluğu organizatörde)',
      licenseUrl: null,
      commercialUse: 'allowed',
      attributionRequired: false,
      attributionText: null,
      attributionLinks: [],
      imageRights: 'per_item',
      retention: 'Organizatör hesabı süresince',
      verifiedAt: null,
      verifiedBy: null
    },
    technicalAccess: 'not_applicable',
    credentialsEnv: null,
    publishAllowed: true,
    userApproval: { approved: true, approvedAt: null, note: 'Mevcut organizatör akışı; her etkinlik editoryal onaydan geçer' },
    eventPageVerified: false,
    adapterFile: 'app/api/organizer/events/route.ts',
    allowedHosts: [],
    limits: { ...DEFAULT_LIMITS },
    fieldCoverage: ['tüm etkinlik alanları', 'satışsız listeleme modu', 'harici bilet / rezervasyon linki'],
    updateMechanism: 'Organizatör paneli → onay kuyruğu (admin/etkinlik-onay) → yayın',
    termsSummary: 'Organizatör sözleşmesi kabulü zorunlu; yayın yalnız admin onayıyla.',
    termsUrl: null,
    issues: [],
    recommendation: 'Organik büyüme kaynağı.'
  },
  {
    id: 'editoryal',
    label: 'Editoryal giriş (admin)',
    platform: null,
    homepage: 'https://admin.biletfeed.com',
    status: 'ACTIVE',
    permission: 'granted',
    method: 'internal',
    kind: 'MANUAL_EDITORIAL',
    legal: {
      license: null,
      licenseUrl: null,
      commercialUse: 'allowed',
      attributionRequired: false,
      attributionText: null,
      attributionLinks: [],
      imageRights: 'per_item',
      retention: 'Süresiz (BiletFeed içeriği)',
      verifiedAt: null,
      verifiedBy: null
    },
    technicalAccess: 'not_applicable',
    credentialsEnv: null,
    publishAllowed: true,
    userApproval: { approved: true, approvedAt: null, note: 'Admin yetkisi (events.manage) ile' },
    eventPageVerified: false,
    adapterFile: 'app/api/admin/events/route.ts',
    allowedHosts: [],
    limits: { ...DEFAULT_LIMITS },
    fieldCoverage: ['tüm etkinlik alanları', 'resmî kaynak', 'görsel kullanım izni'],
    updateMechanism: 'Admin → yeni etkinlik (duplicate kontrolü) → taslak/yayın',
    termsSummary: 'Editör, görsel kullanım iznini ve kaynağı kayda geçirir.',
    termsUrl: null,
    issues: [],
    recommendation: 'Küçük organizatör, mekan, festival ve yerel etkinlikler için.'
  }
];

export function getSourceById(id: string): SourceDefinition | undefined {
  return SOURCE_REGISTRY.find((s) => s.id === id);
}

export function getSourceByPlatform(platform: ExternalPlatform): SourceDefinition | undefined {
  return SOURCE_REGISTRY.find((s) => s.platform === platform);
}

/**
 * `DISCOVERY_SOURCES_ENABLED=izmir-acik-veri` — TEKNİK anahtar. Kaynak adını
 * buraya yazmak veri kullanım izni DEĞİLDİR: izni (`permission: 'granted'`)
 * olmayan kaynak bu listede olsa da çalışmaz (GÖREV 06.3).
 */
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

function hasCredentials(def: SourceDefinition, env: NodeJS.ProcessEnv): boolean {
  return !def.credentialsEnv || Boolean(env[def.credentialsEnv]?.trim());
}

/**
 * Kaynak bu ortamda ÇEKİLEBİLİR mi? Üç bağımsız koşul:
 * 1) hukuki izin (`permission === 'granted'`), 2) kod/kimlik bilgisi hazır,
 * 3) teknik anahtar (`DISCOVERY_SOURCES_ENABLED`).
 */
export function sourceGate(def: SourceDefinition, env: NodeJS.ProcessEnv = process.env): SourceGate {
  if (def.kind === 'ORGANIZER_SUBMISSION' || def.kind === 'MANUAL_EDITORIAL') {
    return { runnable: false, reason: 'Tarama kaynağı değil (panel/admin girişi)' };
  }
  if (['NOT_IMPLEMENTED', 'INACTIVE', 'BROKEN', 'BLOCKED'].includes(def.status)) {
    return { runnable: false, reason: `Durum: ${def.status}` };
  }
  if (!def.adapterFile) return { runnable: false, reason: 'Adaptör yok' };
  if (def.permission !== 'granted') {
    return { runnable: false, reason: `Kullanım izni yok (${def.permission}); env listesi izin yerine geçmez` };
  }
  if (!hasCredentials(def, env)) {
    return { runnable: false, reason: `API anahtarı bekliyor (${def.credentialsEnv})` };
  }
  if (!explicitlyEnabledSources(env).has(def.id)) {
    return { runnable: false, reason: 'Teknik olarak kapalı (DISCOVERY_SOURCES_ENABLED listesinde değil)' };
  }
  return { runnable: true, reason: 'İzinli ve teknik olarak etkin' };
}

/** Kaynaktan gelen kayıt veritabanına yazılıp yayına çıkabilir mi (import modu) */
export function publishGate(def: SourceDefinition | undefined): SourceGate {
  if (!def) return { runnable: false, reason: 'Envanterde tanımsız kaynak' };
  if (def.permission !== 'granted') return { runnable: false, reason: 'Kullanım izni yok' };
  if (!def.publishAllowed) return { runnable: false, reason: 'Yayınlama yetkisi yok' };
  if (!def.userApproval.approved) return { runnable: false, reason: `Kullanıcı yayın onayı yok — ${def.userApproval.note}` };
  return { runnable: true, reason: 'Yayın onaylı' };
}

/** Admin ekranı için ayrık durum rozetleri (GÖREV 06.3) */
export type SourceBadge =
  | 'technically_ready'
  | 'awaiting_api_key'
  | 'awaiting_permission'
  | 'open_license_verified'
  | 'awaiting_live_test'
  | 'active'
  | 'passive'
  | 'failed'
  | 'review_pending';

export const SOURCE_BADGE_LABELS: Record<SourceBadge, string> = {
  technically_ready: 'Teknik olarak hazır',
  awaiting_api_key: 'API anahtarı bekliyor',
  awaiting_permission: 'Kullanım izni bekliyor',
  open_license_verified: 'Açık lisans doğrulandı',
  awaiting_live_test: 'Gerçek kaynak testi bekliyor',
  active: 'Aktif',
  passive: 'Pasif',
  failed: 'Başarısız',
  review_pending: 'İnceleme bekliyor'
};

export function sourceBadges(
  def: SourceDefinition,
  ctx: { env?: NodeJS.ProcessEnv; lastOutcome?: SourceRunOutcome | null; openReviewCount?: number } = {}
): SourceBadge[] {
  const env = ctx.env ?? process.env;
  const out: SourceBadge[] = [];
  const internal = def.kind === 'ORGANIZER_SUBMISSION' || def.kind === 'MANUAL_EDITORIAL';
  const codeReady = !internal && Boolean(def.adapterFile) && !['NOT_IMPLEMENTED', 'INACTIVE', 'BROKEN', 'BLOCKED'].includes(def.status);
  if (codeReady) out.push('technically_ready');
  if (def.credentialsEnv && !hasCredentials(def, env)) out.push('awaiting_api_key');
  if (def.permission !== 'granted') out.push('awaiting_permission');
  if (def.kind === 'OPEN_DATA' && def.permission === 'granted' && def.legal.verifiedBy === 'official_page') {
    out.push('open_license_verified');
  }
  if (codeReady && def.technicalAccess !== 'verified') out.push('awaiting_live_test');
  const gate = sourceGate(def, env);
  if (internal) out.push(def.status === 'ACTIVE' ? 'active' : 'passive');
  else out.push(gate.runnable && publishGate(def).runnable ? 'active' : 'passive');
  if (ctx.lastOutcome && ['failed', 'timeout', 'blocked'].includes(ctx.lastOutcome)) out.push('failed');
  if ((ctx.openReviewCount ?? 0) > 0) out.push('review_pending');
  return out;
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
