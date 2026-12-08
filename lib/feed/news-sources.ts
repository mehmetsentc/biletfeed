/**
 * Feed haber kaynakları kaydı ve izin kapısı (GÖREV 07).
 *
 * İlke: RSS'e veya aramaya erişebilmek yeniden yayın hakkı DEĞİLDİR.
 * Her kaynağın bir lisans/izin sınıfı vardır ve kapı yalnızca buna göre açılır:
 *
 *  - owned          BiletFeed'in kendi içeriği (yayındaki etkinlikler). Otomatik
 *                   taslak + (opt-in açıksa) otomatik yayın uygun. Görsel kendi.
 *  - licensed       Yazılı lisans/izin var (sözleşme referansı notta). Taslak otomatik.
 *  - press_release  Resmî basın bülteni kanalı (organizatör/menajerlik). Taslak otomatik.
 *  - facts_only     Admin değerlendirdi: yalnızca olgular, atıfla, ORİJİNAL metin;
 *                   kaynak görseli/alıntısı kullanılmaz. Taslak otomatik, yayın editörle.
 *  - unverified     Değerlendirilmedi. Kapalı başlar; admin "sinyal" olarak açarsa
 *                   yalnızca başlık+bağlantı kuyruğa düşer, AI taslağı otomatik
 *                   üretilmez (editör tek tek, olgu-temelli taslak isteyebilir).
 *  - not_permitted  Robots/kullanım koşulu engeli. Hiç çekilmez.
 *
 * Kayıt koddadır; admin değişiklikleri (aktif/pasif, lisans sınıfı, not)
 * mevcut `feed_discovery_sources` tablosunda saklanır (migration yok).
 */
import type { RssSource, TavilyQuery } from '@/lib/feed/discovery/sources';

export const NEWS_LICENSES = [
  'owned',
  'licensed',
  'press_release',
  'facts_only',
  'unverified',
  'not_permitted'
] as const;
export type NewsLicense = (typeof NEWS_LICENSES)[number];

export const NEWS_LICENSE_LABELS: Record<NewsLicense, string> = {
  owned: 'BiletFeed içeriği',
  licensed: 'Lisanslı / yazılı izin',
  press_release: 'Resmî basın bülteni',
  facts_only: 'Yalnızca olgu + atıf',
  unverified: 'Değerlendirilmedi',
  not_permitted: 'İzin yok (çekilmez)'
};

export type NewsSourceKind = 'internal' | 'rss' | 'search';

export type NewsSourceDefinition = {
  id: string;
  name: string;
  url: string;
  kind: NewsSourceKind;
  lang: 'tr' | 'en';
  license: NewsLicense;
  /** Varsayılan çalıştırma durumu (admin geçersiz kılabilir). */
  active: boolean;
  categories: string[];
  note: string;
  /** search türü için sorgu */
  query?: Omit<TavilyQuery, 'query'> & { query: string };
};

const UNEVALUATED_NOTE =
  'Kullanım koşulları ve robots.txt bu çalışmada doğrulanamadı (çalışma ortamından erişim yok). Admin değerlendirmeden açılmamalı.';

function rss(
  id: string,
  name: string,
  url: string,
  lang: 'tr' | 'en',
  categories: string[],
  extra: Partial<NewsSourceDefinition> = {}
): NewsSourceDefinition {
  return { id, name, url, kind: 'rss', lang, license: 'unverified', active: false, categories, note: UNEVALUATED_NOTE, ...extra };
}

/** Takvim yılına göre arama sorgusu ("2026" sabit kodlaması yerine). */
export function currentSearchYear(now = new Date()): number {
  return new Date(now.getTime() + 3 * 3_600_000).getUTCFullYear();
}

function search(id: string, name: string, query: string, timeRange: 'day' | 'week', categories: string[]): NewsSourceDefinition {
  return {
    id,
    name,
    url: 'https://api.tavily.com/search',
    kind: 'search',
    lang: 'tr',
    license: 'unverified',
    active: false,
    categories,
    note: 'Arama sonuçları rastgele sitelerden gelir; her sonucun kaynağı ayrı değerlendirilmeden yeniden yayın hakkı varsayılamaz. Yalnızca sinyal.',
    query: { query, topic: 'news', timeRange }
  };
}

export const NEWS_SOURCE_REGISTRY: NewsSourceDefinition[] = [
  {
    id: 'biletfeed-events',
    name: 'BiletFeed',
    url: 'https://biletfeed.com/etkinlikler',
    kind: 'internal',
    lang: 'tr',
    license: 'owned',
    active: true,
    categories: ['konser', 'festival', 'etkinlik'],
    note: 'Platformdaki yayında etkinliklerden haber/duyuru. Görsel etkinliğin kendi kapağıdır.'
  },
  // Türkçe yayınlar
  rss('hurriyet-muzik', 'Hürriyet Müzik', 'https://www.hurriyet.com.tr/rss/muzik', 'tr', ['müzik', 'konser']),
  rss('milliyet-magazin', 'Milliyet Magazin', 'https://www.milliyet.com.tr/rss/rssNew/magazinRss.xml', 'tr', ['magazin']),
  rss('sabah-muzik', 'Sabah Müzik', 'https://www.sabah.com.tr/rss/muzik', 'tr', ['müzik', 'konser']),
  rss('ntv-muzik', 'NTV Müzik', 'https://www.ntv.com.tr/rss/muzik', 'tr', ['müzik']),
  rss('jazz-dergisi', 'Jazz Dergisi', 'https://www.jazzdergisi.com/feed', 'tr', ['konser', 'festival', 'röportaj']),
  rss('extreminal', 'Extreminal', 'https://www.extreminal.com/tr/feed', 'tr', ['konser', 'festival']),
  rss('gecce', 'Gecce Magazin', 'https://www.gecce.com.tr/rss.xml', 'tr', ['magazin', 'konser']),
  // Uluslararası yayınlar — hiçbiri otomatik izinli kabul edilmez
  rss('pitchfork', 'Pitchfork News', 'https://pitchfork.com/feed/feed-news/rss', 'en', ['müzik']),
  rss('rolling-stone', 'Rolling Stone Music', 'https://www.rollingstone.com/music/music-news/feed/', 'en', ['müzik']),
  rss('nme', 'NME Music', 'https://www.nme.com/news/music/feed', 'en', ['müzik', 'festival']),
  rss('billboard', 'Billboard', 'https://www.billboard.com/feed/', 'en', ['müzik', 'listeler']),
  rss('variety-music', 'Variety Music', 'https://variety.com/v/music/feed/', 'en', ['müzik', 'endüstri']),
  rss('mbw', 'Music Business Worldwide', 'https://www.musicbusinessworldwide.com/feed/', 'en', ['endüstri']),
  rss('mixmag', 'Mixmag', 'https://mixmag.net/rss.xml', 'en', ['elektronik']),
  rss('ra', 'Resident Advisor', 'https://ra.co/xml/news.xml', 'en', ['elektronik', 'gece hayatı']),
  rss('edm-com', 'EDM.com', 'https://edm.com/.rss/full/', 'en', ['elektronik']),
  rss('beatport-news', 'Beatport', 'https://www.beatport.com/', 'en', ['elektronik'], {
    note: 'Beatport bir mağaza/katalogdur; haber yayını için resmî RSS doğrulanmadı. İş ortaklığı/API olmadan kullanılmaz.'
  }),
  rss('djmag', 'DJ Mag', 'https://djmag.com/', 'en', ['elektronik'], {
    license: 'not_permitted',
    note: 'Önceki ekip notu: robots.txt AI/scraper botlarını açıkça yasaklıyor. Yeniden doğrulanana kadar çekilmez.'
  }),
  // Aramalar (Tavily) — yalnızca sinyal
  search('tavily-konser-tr', 'Arama: konser duyuruları', 'konser duyurusu Türkiye {YIL} bilet', 'week', ['konser']),
  search('tavily-festival-tr', 'Arama: festivaller', 'festival Türkiye {YIL} etkinlik', 'week', ['festival']),
  search('tavily-ege-yaz', 'Arama: Bodrum/Muğla gece hayatı', 'Bodrum Muğla Marmaris konser parti {YIL}', 'week', ['gece hayatı']),
  search('tavily-tour-en', 'Arama: Türkiye turneleri (EN)', 'Turkey concert tour announcement {YIL}', 'week', ['konser']),
  search('tavily-elektronik', 'Arama: elektronik müzik', 'elektronik müzik DJ festival parti haberleri {YIL}', 'week', ['elektronik'])
];

/**
 * GÖREV 07.1 — Hak matrisi. Bir izin sınıfı tüm kullanım haklarının garantisi
 * DEĞİLDİR: her hak ayrı doğrulanır ve admin tarafından (gerekçe + audit ile)
 * açılır. `owned` dışında hiçbir sınıf varsayılan olarak hak taşımaz;
 * `not_permitted` hiçbir hakkı açamaz.
 */
export const NEWS_RIGHTS = [
  'autoFetch',
  'metadata',
  'fullText',
  'aiProcessing',
  'originalArticle',
  'imageUse',
  'videoEmbed',
  'commercial',
  'publish'
] as const;
export type NewsRight = (typeof NEWS_RIGHTS)[number];
export type NewsRights = Record<NewsRight, boolean> & { retentionDays: number | null };

export const NEWS_RIGHT_LABELS: Record<NewsRight, string> = {
  autoFetch: 'Otomatik kaynak erişimi',
  metadata: 'Başlık/bağlantı (metadata) kullanımı',
  fullText: 'Tam metin işleme',
  aiProcessing: 'AI ile işleme',
  originalArticle: 'Özgün haber oluşturma',
  imageUse: 'Görsel kullanımı',
  videoEmbed: 'Video embed',
  commercial: 'Ticari kullanım',
  publish: 'Yayınlama'
};

export function defaultRights(license: NewsLicense): NewsRights {
  const all = license === 'owned';
  const r = Object.fromEntries(NEWS_RIGHTS.map((k) => [k, all])) as Record<NewsRight, boolean>;
  return { ...r, retentionDays: null };
}

export function effectiveRights(license: NewsLicense, override?: Partial<NewsRights> | null): NewsRights {
  const base = defaultRights(license);
  if (license === 'owned' || license === 'not_permitted' || !override) return base;
  const out = { ...base };
  for (const k of NEWS_RIGHTS) if (typeof override[k] === 'boolean') out[k] = override[k] as boolean;
  if (typeof override.retentionDays === 'number' && override.retentionDays > 0) out.retentionDays = override.retentionDays;
  return out;
}

/** Kapıların girdisi: sınıf + (varsa) açıkça verilmiş haklar. */
export type SourceCaps = { license: NewsLicense; rights?: Partial<NewsRights> | null };

export type NewsSourceOverride = {
  active?: boolean;
  license?: NewsLicense;
  rights?: Partial<NewsRights>;
  note?: string;
  changedBy?: string;
  changedAt?: string;
};

export type EffectiveNewsSource = NewsSourceDefinition & {
  rights: NewsRights;
  overridden: boolean;
  changedBy?: string;
  changedAt?: string;
};

export function applyOverride(def: NewsSourceDefinition, ov?: NewsSourceOverride | null): EffectiveNewsSource {
  if (!ov) return { ...def, rights: defaultRights(def.license), overridden: false };
  const license = ov.license && NEWS_LICENSES.includes(ov.license) ? ov.license : def.license;
  return {
    ...def,
    license,
    rights: effectiveRights(license, ov.rights),
    // not_permitted bir kaynak admin tarafından "aktif" işaretlense bile çalışmaz
    active: license === 'not_permitted' ? false : (ov.active ?? def.active),
    note: ov.note?.trim() ? ov.note.trim() : def.note,
    overridden: true,
    changedBy: ov.changedBy,
    changedAt: ov.changedAt
  };
}

function rightsOf(caps: SourceCaps): NewsRights {
  return effectiveRights(caps.license, caps.rights);
}

/** Kaynak otomatik çekilebilir mi? Etkin + otomatik erişim ve metadata hakkı açıkça verilmiş olmalı. */
export function canFetch(source: SourceCaps & { active: boolean }): boolean {
  if (!source.active || source.license === 'not_permitted') return false;
  const r = rightsOf(source);
  return r.autoFetch && r.metadata;
}

/** Kuyruğa düşen öğe için AI taslağı otomatik üretilebilir mi? */
export function canAutoDraft(caps: SourceCaps): boolean {
  const classOk =
    caps.license === 'owned' || caps.license === 'licensed' || caps.license === 'press_release' || caps.license === 'facts_only';
  const r = rightsOf(caps);
  return classOk && r.autoFetch && r.aiProcessing && r.originalArticle;
}

/** Editör elle olgu-temelli taslak isteyebilir mi? (AI işleme + özgün haber hakkı gerekir) */
export function canManualDraft(caps: SourceCaps): boolean {
  if (caps.license === 'not_permitted') return false;
  const r = rightsOf(caps);
  return r.aiProcessing && r.originalArticle;
}

/** Otomatik yayın (opt-in açıkken bile) yalnızca bu sınıflar ve açık yayın hakkıyla. AI içeriği ayrıca hiç otomatik yayınlanmaz. */
export function canAutoPublish(caps: SourceCaps): boolean {
  return (caps.license === 'owned' || caps.license === 'licensed') && rightsOf(caps).publish;
}

/**
 * Kaynağın görseli kapak olarak kullanılabilir mi? Yalnızca görsel hakkı AÇIKÇA
 * doğrulanmışsa (basın bülteninin kamuya açık olması görsellerin serbest olduğu anlamına gelmez).
 */
export function canUseSourceImage(caps: SourceCaps): boolean {
  return rightsOf(caps).imageUse;
}

export function resolveSearchQuery(def: NewsSourceDefinition, now = new Date()): TavilyQuery | null {
  if (!def.query) return null;
  return { ...def.query, query: def.query.query.replace('{YIL}', String(currentSearchYear(now))) };
}

export function toRssSource(def: NewsSourceDefinition): RssSource {
  return { name: def.name, url: def.url, lang: def.lang, tags: def.categories };
}

/** Kuyruk kaydındaki sourceName'den kaynağı bulur (eski kayıtlar için ad eşleşmesi). */
export function findSourceByName(
  sources: EffectiveNewsSource[],
  sourceName: string | null | undefined
): EffectiveNewsSource | null {
  if (!sourceName) return null;
  const key = sourceName.trim().toLocaleLowerCase('tr-TR');
  return sources.find((s) => s.name.toLocaleLowerCase('tr-TR') === key) ?? null;
}
