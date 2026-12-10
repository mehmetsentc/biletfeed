/**
 * Admin tabloları için sunucu taraflı liste parametreleri (saf).
 * Filtreler URL'de tutulur; sayfa yenilense veya bağlantı paylaşılsa da aynı
 * görünüm açılır. Değerler beyaz listeyle doğrulanır; bilinmeyen değer yok sayılır.
 */

export const ADMIN_PAGE_SIZE = 25;
const MAX_PAGE = 10_000;
const MAX_QUERY = 120;

export type RawSearchParams = Record<string, string | string[] | undefined>;

export function firstParam(sp: RawSearchParams, key: string): string | undefined {
  const v = sp[key];
  const s = Array.isArray(v) ? v[0] : v;
  return s?.trim() || undefined;
}

export function parsePage(sp: RawSearchParams): number {
  const n = Number.parseInt(firstParam(sp, 'sayfa') ?? '1', 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, MAX_PAGE);
}

export function parseQuery(sp: RawSearchParams): string | undefined {
  const q = firstParam(sp, 'q');
  return q ? q.slice(0, MAX_QUERY) : undefined;
}

/** Yalnız izin verilen değerlerden biri; aksi halde undefined. */
export function parseEnum<T extends string>(sp: RawSearchParams, key: string, allowed: readonly T[]): T | undefined {
  const v = firstParam(sp, key);
  return v && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
}

export function pageWindow(page: number, size = ADMIN_PAGE_SIZE) {
  return { skip: (page - 1) * size, take: size };
}

export function totalPages(total: number, size = ADMIN_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / size));
}

/**
 * Mevcut filtreleri koruyarak yeni adres üretir. `undefined`/boş değer parametreyi
 * kaldırır. Filtre değişince sayfa 1'e döner (yalnız sayfa değişiyorsa korunur).
 */
export function buildListHref(
  basePath: string,
  current: Record<string, string | undefined>,
  patch: Record<string, string | number | undefined>
): string {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(current)) if (v) next[k] = v;
  const onlyPage = Object.keys(patch).every((k) => k === 'sayfa');
  if (!onlyPage) delete next.sayfa;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === '' || (k === 'sayfa' && Number(v) <= 1)) delete next[k];
    else next[k] = String(v);
  }
  const qs = new URLSearchParams(next).toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

/** Listede gösterilen aralık metni: "26–50 / 132" */
export function rangeLabel(page: number, shown: number, total: number, size = ADMIN_PAGE_SIZE): string {
  if (total === 0 || shown === 0) return `0 / ${total}`;
  const start = (page - 1) * size + 1;
  return `${start.toLocaleString('tr-TR')}–${(start + shown - 1).toLocaleString('tr-TR')} / ${total.toLocaleString('tr-TR')}`;
}
