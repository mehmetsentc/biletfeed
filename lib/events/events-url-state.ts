/**
 * /etkinlikler keşif ekranının filtre durumu ↔ URL sorgu parametreleri.
 *
 * Amaç: paylaşılabilir / geri tuşuyla korunabilir liste görünümü. Saf
 * fonksiyonlar (DOM yok) — birim testli. Bilinmeyen parametreler (utm_*,
 * sehir, tarih, donem, online …) olduğu gibi korunur.
 */
import type {
  DateFilter,
  EventsFilters,
  FormatFilter,
  PriceFilter
} from '@/components/events/events-filter-types';
import type { EventSortOption } from '@/lib/events/sort-events';

export type FeedPillId =
  | 'all'
  | 'konser'
  | 'party'
  | 'festival'
  | 'tiyatro'
  | 'standup'
  | 'spor'
  | 'cocuk'
  | 'elektronik'
  | 'workshop'
  | 'diger';

export interface EventsUrlState {
  q: string;
  filters: EventsFilters;
  sort: EventSortOption;
  pill: FeedPillId;
  allCities: boolean;
}

export const DEFAULT_SORT: EventSortOption = 'date-asc';

/** Bu modülün yönettiği anahtarlar; diğerleri dokunulmadan korunur. */
export const MANAGED_KEYS = [
  'q',
  'kategori',
  'fiyat',
  'zaman',
  'gun',
  'format',
  'sirala',
  'tur',
  'tum'
] as const;

const PRICE_TO_URL: Record<PriceFilter, string> = { free: 'ucretsiz', paid: 'ucretli' };
const DATE_TO_URL: Record<Exclude<DateFilter, 'pick'>, string> = {
  today: 'bugun',
  tomorrow: 'yarin',
  week: 'hafta',
  weekend: 'haftasonu'
};
const SORT_TO_URL: Record<EventSortOption, string> = {
  'date-asc': 'tarih',
  'date-desc': 'tarih-gec',
  'price-asc': 'fiyat-artan',
  'price-desc': 'fiyat-azalan',
  relevance: 'onerilen'
};
const FORMATS: FormatFilter[] = ['concert', 'festival', 'theatre', 'sports', 'workshop', 'online'];
const PILLS: FeedPillId[] = [
  'all',
  'konser',
  'party',
  'festival',
  'tiyatro',
  'standup',
  'spor',
  'cocuk',
  'elektronik',
  'workshop',
  'diger'
];

const SLUG_RE = /^[a-z0-9-]{1,64}$/;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function invert<K extends string, V extends string>(rec: Record<K, V>): Map<V, K> {
  return new Map(Object.entries(rec).map(([k, v]) => [v as V, k as K]));
}
const URL_TO_PRICE = invert(PRICE_TO_URL);
const URL_TO_DATE = invert(DATE_TO_URL);
const URL_TO_SORT = invert(SORT_TO_URL);

function readList(params: URLSearchParams, key: string): string[] {
  const raw = params.get(key);
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const v = part.trim().toLowerCase();
    if (v && !out.includes(v)) out.push(v);
  }
  return out.slice(0, 20);
}

export function parseEventsUrlState(params: URLSearchParams): EventsUrlState {
  const price = readList(params, 'fiyat')
    .map((v) => URL_TO_PRICE.get(v))
    .filter((v): v is PriceFilter => Boolean(v));

  const date: DateFilter[] = readList(params, 'zaman')
    .map((v) => URL_TO_DATE.get(v))
    .filter((v): v is Exclude<DateFilter, 'pick'> => Boolean(v));

  const gun = params.get('gun') ?? '';
  const customDate = ISO_DAY_RE.test(gun) ? gun : '';
  if (customDate) date.push('pick');

  const categories = readList(params, 'kategori').filter((v) => SLUG_RE.test(v));
  const formats = readList(params, 'format').filter((v): v is FormatFilter =>
    (FORMATS as string[]).includes(v)
  );

  const sort = URL_TO_SORT.get(params.get('sirala') ?? '') ?? DEFAULT_SORT;
  const turRaw = params.get('tur') ?? 'all';
  const pill = (PILLS as string[]).includes(turRaw) ? (turRaw as FeedPillId) : 'all';

  return {
    q: (params.get('q') ?? '').slice(0, 120),
    filters: { price, date, categories, formats, customDate },
    sort,
    pill,
    allCities: params.get('tum') === '1'
  };
}

/**
 * Mevcut parametrelerin üzerine durumu yazar; varsayılan değerler URL'den
 * düşer (temiz, kısa adresler). Bilinmeyen anahtarlar korunur.
 */
export function serializeEventsUrlState(
  state: EventsUrlState,
  base: URLSearchParams
): URLSearchParams {
  const next = new URLSearchParams(base);
  for (const key of MANAGED_KEYS) next.delete(key);

  const q = state.q.trim();
  if (q) next.set('q', q);

  const { filters } = state;
  if (filters.categories.length) next.set('kategori', filters.categories.join(','));
  if (filters.price.length) next.set('fiyat', filters.price.map((p) => PRICE_TO_URL[p]).join(','));

  const zaman = filters.date
    .filter((d): d is Exclude<DateFilter, 'pick'> => d !== 'pick')
    .map((d) => DATE_TO_URL[d]);
  if (zaman.length) next.set('zaman', zaman.join(','));
  if (filters.date.includes('pick') && ISO_DAY_RE.test(filters.customDate)) {
    next.set('gun', filters.customDate);
  }

  if (filters.formats.length) next.set('format', filters.formats.join(','));
  if (state.sort !== DEFAULT_SORT) next.set('sirala', SORT_TO_URL[state.sort]);
  if (state.pill !== 'all') next.set('tur', state.pill);
  if (state.allCities) next.set('tum', '1');

  return next;
}

/** Sıra bağımsız karşılaştırma için kanonik sorgu metni. */
export function canonicalQuery(params: URLSearchParams): string {
  const entries = [...params.entries()].sort(([a], [b]) => a.localeCompare(b));
  return new URLSearchParams(entries).toString();
}
