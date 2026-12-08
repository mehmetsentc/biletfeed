/**
 * Editoryal kapsam ön filtresi (AI'dan ÖNCE, ücretsiz).
 *
 * Kapsam: konser, festival, sanatçı, DJ/elektronik, magazin (eğlence), gece
 * hayatı, kültür-sanat, müzik, eğlence endüstrisi, albüm, turne, iptal/erteleme,
 * konser videoları, röportaj, beach club, eğlence turizmi, mekân açılışları, ödüller.
 * Kapsam dışı: genel siyaset, suç/asayiş, ekonomi — eğlence bağlantısı yoksa.
 *
 * Sonuç üç değerlidir: in_scope / out_of_scope / uncertain. `uncertain`
 * öğeler AI analizine gider (kısa istem); `out_of_scope` AI maliyetine girmez.
 */
import { foldTurkish } from '@/lib/feed/dedupe';

export type ScopeVerdict = 'in_scope' | 'out_of_scope' | 'uncertain';

export type ScopeCategory =
  | 'konser'
  | 'festival'
  | 'elektronik'
  | 'magazin'
  | 'gece-hayati'
  | 'kultur-sanat'
  | 'muzik'
  | 'endustri'
  | 'video'
  | 'iptal-erteleme';

/** Kökler katlanmış (ı→i, ş→s…) ve küçük harf; kelime başı eşleşir. */
const CATEGORY_TERMS: Record<ScopeCategory, string[]> = {
  konser: ['konser', 'concert', 'sahne al', 'turne', 'tour', 'gig', 'live at', 'canli performans', 'arena', 'stadyum konser'],
  festival: ['festival', 'fest ', 'lineup', 'line-up', 'kadro aciklan', 'headliner'],
  elektronik: ['dj', 'techno', 'tekno', 'house muzik', 'elektronik muzik', 'electronic music', 'rave', 'edm', 'b2b', 'boiler room', 'club night'],
  magazin: ['magazin', 'unlu', 'sarkici', 'oyuncu', 'celebrity', 'dizi yildizi', 'kirmizi hali', 'red carpet'],
  'gece-hayati': ['gece hayati', 'nightlife', 'kulup', 'club', 'beach club', 'parti', 'party', 'after party', 'bar acilis'],
  'kultur-sanat': ['tiyatro', 'theatre', 'theater', 'opera', 'bale', 'ballet', 'sergi', 'exhibition', 'muze', 'stand-up', 'standup', 'gosteri', 'muzikal', 'sinema', 'film festival'],
  muzik: ['muzik', 'music', 'album', 'single', 'sarki', 'song', 'klip', 'sanatci', 'artist', 'grup', 'band', 'rapci', 'rapper', 'spotify', 'listede', 'chart', 'billboard'],
  endustri: ['plak sirketi', 'record label', 'menajer', 'telif', 'streaming', 'bilet satis', 'ticketing', 'promoter', 'organizator'],
  video: ['video', 'klip', 'performans videosu', 'youtube', 'canli kayit'],
  'iptal-erteleme': ['iptal', 'ertelendi', 'erteleme', 'cancel', 'postpone', 'yeni tarih', 'rescheduled']
};

const AWARD_TERMS = ['grammy', 'odul', 'award', 'mtv', 'altin portakal', 'eurovision', 'brit awards', 'altin kelebek'];
const VENUE_TERMS = ['mekan', 'venue', 'acildi', 'acilis', 'opening', 'kapilarini acti'];

/** Eğlence bağlantısı yoksa kapsam dışı sayılan konular */
const EXCLUDE_TERMS = [
  'secim', 'election', 'ak parti', 'chp', 'dem parti', 'iyi parti', 'milletvekili', 'bakan ', 'cumhurbaskani', 'meclis', 'parti genel baskani', 'akp', 'mhp',
  'cinayet', 'murder', 'tutuklandi', 'gozalti', 'arrested', 'saldiri', 'attack', 'deprem', 'kaza', 'olu ', 'yarali',
  'enflasyon', 'faiz', 'borsa', 'dolar kuru', 'merkez bankasi', 'stock market', 'interest rate', 'vergi',
  'futbol', 'super lig', 'transfer', 'mac sonucu', 'basketbol', 'football', 'nba', 'premier league'
];

function containsTerm(text: string, term: string, from = 0): boolean {
  const idx = text.indexOf(term, from);
  if (idx < 0) return false;
  // kelime başı: önceki karakter harf/rakam olmamalı
  const startOk = idx === 0 || !/[a-z0-9]/.test(text[idx - 1]);
  // kısa terimlerde (dj, edm, mtv) kelime sonu da aranır: "djokovic" eşleşmez
  const end = idx + term.length;
  const endOk = term.length > 4 || end >= text.length || !/[a-z0-9]/.test(text[end]);
  if (startOk && endOk) return true;
  return containsTerm(text, term, idx + 1);
}

export type ScopeResult = {
  verdict: ScopeVerdict;
  score: number;
  categories: ScopeCategory[];
  excludedBy: string[];
  reason: string;
};

export function scoreEditorialScope(input: { title: string; snippet?: string | null }): ScopeResult {
  const text = ` ${foldTurkish(`${input.title} ${input.snippet ?? ''}`).replace(/\s+/g, ' ')} `;
  const titleText = ` ${foldTurkish(input.title)} `;
  const categories: ScopeCategory[] = [];
  let score = 0;

  for (const [cat, terms] of Object.entries(CATEGORY_TERMS) as Array<[ScopeCategory, string[]]>) {
    const hits = terms.filter((t) => containsTerm(text, t));
    if (hits.length === 0) continue;
    categories.push(cat);
    score += hits.length;
    if (terms.some((t) => containsTerm(titleText, t))) score += 2;
  }
  if (AWARD_TERMS.some((t) => containsTerm(text, t))) score += 2;
  if (VENUE_TERMS.some((t) => containsTerm(text, t)) && categories.length > 0) score += 1;

  const excludedBy = EXCLUDE_TERMS.filter((t) => containsTerm(text, t)).map((t) => t.trim());

  if (excludedBy.length > 0 && score < 3) {
    return { verdict: 'out_of_scope', score, categories, excludedBy, reason: `Kapsam dışı konu: ${excludedBy.slice(0, 3).join(', ')}` };
  }
  if (score === 0) {
    return { verdict: 'out_of_scope', score, categories, excludedBy, reason: 'Eğlence/müzik/etkinlik sinyali yok' };
  }
  if (score >= 3 && excludedBy.length === 0) {
    return { verdict: 'in_scope', score, categories, excludedBy, reason: `Kapsamda: ${categories.join(', ')}` };
  }
  return {
    verdict: 'uncertain',
    score,
    categories,
    excludedBy,
    reason: excludedBy.length ? `Karışık sinyal (${excludedBy.slice(0, 2).join(', ')})` : 'Zayıf sinyal'
  };
}

/** Feed bölümlerine eşleme (UX: Konserler, Festivaller, Elektronik Müzik...) */
export const SCOPE_TO_FEED_SECTION: Record<ScopeCategory, string> = {
  konser: 'konserler',
  festival: 'festivaller',
  elektronik: 'elektronik-muzik',
  magazin: 'magazin',
  'gece-hayati': 'gece-hayati',
  'kultur-sanat': 'kultur-sanat',
  muzik: 'sanatcilar',
  endustri: 'sanatcilar',
  video: 'videolar',
  'iptal-erteleme': 'son-dakika'
};

/**
 * Bugün var olan varsayılan feed kategorilerine (DEFAULT_FEED_CATEGORIES) yedek eşleme.
 * Bölüm kategorisi (ör. 'elektronik-muzik') admin tarafından açılmadıysa bunlar kullanılır.
 */
export const SCOPE_TO_DEFAULT_CATEGORY: Record<ScopeCategory, string> = {
  konser: 'konser-haberleri',
  festival: 'festival-haberleri',
  elektronik: 'muzik-haberleri',
  muzik: 'muzik-haberleri',
  endustri: 'muzik-haberleri',
  magazin: 'eglence-haberleri',
  'gece-hayati': 'eglence-haberleri',
  'kultur-sanat': 'eglence-haberleri',
  video: 'eglence-haberleri',
  'iptal-erteleme': 'etkinlik-duyurulari'
};
