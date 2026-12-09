/**
 * Feed haberleri için "aynı haber mi?" sezgisi (saf fonksiyonlar, DB/AI yok).
 *
 * Aynı olay farklı kaynaklardan farklı başlıklarla gelir
 * ("Gaerea nisan'da Türkiye'de üç konser verecek" /
 *  "Gaerea 2026 baharında Yunanistan ve Türkiye'de sahne alacak").
 * Bu yüzden iki sinyal kullanılır:
 *  1) Aynı sanatçı (artistName) kısa bir zaman penceresi içinde
 *  2) Başlık benzerliği (Türkçe eklerine dayanıklı, kök-önek Jaccard)
 */

export type DedupeCandidate = {
  id: string;
  title: string;
  artistName?: string | null;
  /** Haberin oluşturulma/yayın zamanı */
  date: Date;
};

const STOPWORDS = new Set([
  've', 'ile', 'bir', 'bu', 'da', 'de', 'icin', 'için', 'mi', 'mu', 'ne', 'olarak', 'gibi',
  'daha', 'en', 'cok', 'çok', 'ilk', 'yeni', 'son', 'the', 'and', 'of', 'in', 'on', 'at',
  'to', 'a', 'an', 'for', 'with', 'from', 'by', 'her', 'tum', 'tüm', 'ise', 'ki', 'ya'
]);

/** Kök karşılaştırması için önek uzunluğu (Türkçe ekleri büyük ölçüde atar) */
const STEM_LENGTH = 5;

export const TITLE_SIMILARITY_THRESHOLD = 0.5;
export const SAME_ARTIST_WINDOW_DAYS = 5;

export function foldTurkish(input: string): string {
  return input
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '');
}

export function titleStems(title: string): Set<string> {
  const tokens = foldTurkish(title)
    .replace(/['’`]/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
  return new Set(tokens.map((t) => t.slice(0, STEM_LENGTH)));
}

export function titleSimilarity(a: string, b: string): number {
  const sa = titleStems(a);
  const sb = titleStems(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter += 1;
  return inter / (sa.size + sb.size - inter);
}

export function artistKey(name: string | null | undefined): string | null {
  if (!name) return null;
  const key = foldTurkish(name).replace(/[^a-z0-9]+/g, ' ').trim();
  return key.length >= 2 ? key : null;
}

export function isSameStory(a: DedupeCandidate, b: DedupeCandidate): boolean {
  const ka = artistKey(a.artistName);
  const kb = artistKey(b.artistName);
  if (ka && kb && ka === kb) {
    const diffDays = Math.abs(a.date.getTime() - b.date.getTime()) / 86_400_000;
    if (diffDays <= SAME_ARTIST_WINDOW_DAYS) return true;
  }
  return titleSimilarity(a.title, b.title) >= TITLE_SIMILARITY_THRESHOLD;
}

/**
 * Adayları sırayla (öncelik sırası: en yeni önce) dolaşır; daha önce yayınlanmış
 * ya da bu turda zaten seçilmiş bir haberle aynı olanları eler.
 */
export function pickUniqueStories<T extends DedupeCandidate>(
  candidates: T[],
  existing: DedupeCandidate[]
): { unique: T[]; duplicates: Array<{ item: T; duplicateOf: string }> } {
  const accepted: DedupeCandidate[] = [];
  const unique: T[] = [];
  const duplicates: Array<{ item: T; duplicateOf: string }> = [];
  for (const item of candidates) {
    const match =
      existing.find((e) => isSameStory(item, e)) ?? accepted.find((e) => isSameStory(item, e));
    if (match) {
      duplicates.push({ item, duplicateOf: match.id });
      continue;
    }
    accepted.push(item);
    unique.push(item);
  }
  return { unique, duplicates };
}

// ---------------------------------------------------------------------------
// GÖREV 07: kanonik URL, normalize başlık ve "güncelleme mi yeni haber mi?"
// ---------------------------------------------------------------------------

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|mc_|ref$|ref_src$|igshid$|cmpid$|ito$|ncid$|amp$|output$)/i;

/**
 * Aynı makalenin farklı URL biçimlerini tek anahtara indirger:
 * şema/www/sondaki eğik çizgi/izleme parametreleri/fragment/AMP yolu.
 */
export function canonicalizeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.|amp\.)/, '');
  let path = url.pathname.replace(/\/amp\/?$/i, '/').replace(/\/+$/, '');
  if (!path) path = '';
  const params = [...url.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.test(k))
    .sort(([a], [b]) => a.localeCompare(b));
  const query = params.length ? `?${params.map(([k, v]) => `${k}=${v}`).join('&')}` : '';
  return `${host}${path.toLowerCase()}${query}`;
}

/** Karşılaştırma için başlık: katlanmış, noktalamasız, tek boşluk. */
export function normalizeTitle(title: string): string {
  return foldTurkish(title).replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Bir haberi var olan haberin GÜNCELLEMESİ yapan sinyaller */
const UPDATE_SIGNALS = [
  'iptal', 'ertelendi', 'ertelen', 'yeni tarih', 'tarih degisti', 'mekan degisti', 'ek seans', 'ikinci konser',
  'tukendi', 'sold out', 'guncelleme', 'aciklama yapti', 'cancel', 'postpone', 'rescheduled', 'new date', 'update',
  'kadro aciklandi', 'lineup update', 'saat degisti'
];

export function detectUpdateSignals(text: string): string[] {
  const t = ` ${foldTurkish(text)} `;
  return UPDATE_SIGNALS.filter((s) => t.includes(s));
}

export type StoryRelation =
  | { kind: 'new' }
  | { kind: 'duplicate'; of: string; by: 'canonical_url' | 'title' | 'artist_window' }
  | { kind: 'update'; of: string; signals: string[] };

export type StoryRef = DedupeCandidate & { canonicalUrl?: string | null; eventId?: string | null };

/**
 * Aday ile mevcut haberlerin ilişkisi:
 * - aynı kanonik URL → kesin tekrar
 * - aynı olay (sezgi) + güncelleme sinyali (iptal/erteleme/yeni tarih...) → güncelleme
 * - aynı olay → tekrar
 * Sanatçı adı tek başına birleştirme sebebi değildir: aynı ad + zaman penceresi
 * yalnızca "aynı olay" sezgisinin bir parçasıdır, kayıtları birleştirmez.
 */
export function classifyStoryRelation(
  candidate: StoryRef & { snippet?: string | null },
  existing: StoryRef[]
): StoryRelation {
  const canon = candidate.canonicalUrl ?? null;
  if (canon) {
    const same = existing.find((e) => e.canonicalUrl && e.canonicalUrl === canon);
    if (same) return { kind: 'duplicate', of: same.id, by: 'canonical_url' };
  }
  const signals = detectUpdateSignals(`${candidate.title} ${candidate.snippet ?? ''}`);
  const sameEvent = candidate.eventId ? existing.find((e) => e.eventId && e.eventId === candidate.eventId) : undefined;
  const match = sameEvent ?? existing.find((e) => isSameStory(candidate, e));
  if (!match) return { kind: 'new' };
  if (signals.length > 0) {
    const matchSignals = detectUpdateSignals(match.title);
    const fresh = signals.filter((s) => !matchSignals.includes(s));
    if (fresh.length > 0) return { kind: 'update', of: match.id, signals: fresh };
  }
  const ka = artistKey(candidate.artistName);
  const by = ka && ka === artistKey(match.artistName) ? 'artist_window' : 'title';
  return { kind: 'duplicate', of: match.id, by };
}
