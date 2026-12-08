/**
 * Onaylı etkinlik düzenlemelerinde yeniden editoryal onay kuralı (GÖREV 06.4).
 *
 * Önemli alan değişikliği (ad, sanatçı, mekan, şehir, tarih, satış/rezervasyon linki,
 * satış şekli, görseller, niteliği değiştiren açıklama) canlı sürüme uygulanmaz:
 * `seo.pendingRevision` içinde bekler, admin onaylayınca uygulanır. Yazım düzeltmesi gibi
 * önemsiz değişiklikler doğrudan uygulanır. Bu modül saf mantıktır (DB yok).
 */

export const SIGNIFICANT_FIELDS = [
  'title',
  'performers',
  'venue',
  'city',
  'dates',
  'externalLink',
  'listingMode',
  'isFree',
  'category',
  'online',
  'images',
  'description'
] as const;
export type SignificantField = (typeof SIGNIFICANT_FIELDS)[number];

export const SIGNIFICANT_FIELD_LABELS: Record<SignificantField, string> = {
  title: 'Etkinlik adı',
  performers: 'Sanatçı / sahne alanlar',
  venue: 'Mekan',
  city: 'Şehir',
  dates: 'Tarih / seanslar',
  externalLink: 'Satış / rezervasyon bağlantısı',
  listingMode: 'Satış şekli',
  isFree: 'Ücretli / ücretsiz',
  category: 'Kategori',
  online: 'Çevrim içi / fiziksel',
  images: 'Etkinlik görselleri',
  description: 'Açıklama (önemli değişiklik)'
};

/** Bilet sahiplerini etkileyen alanlar: onayda duyuru zorunlu */
export const HOLDER_IMPACT_FIELDS: readonly SignificantField[] = ['dates', 'venue', 'city', 'online', 'title', 'performers'];

/** Patch anahtarı → önemli alan eşlemesi (organizatör PATCH şeması) */
export const PATCH_KEY_FIELD: Record<string, SignificantField> = {
  title: 'title',
  performers: 'performers',
  venueId: 'venue',
  venueName: 'venue',
  venueAddress: 'venue',
  citySlug: 'city',
  startDate: 'dates',
  endDate: 'dates',
  sessions: 'dates',
  externalLink: 'externalLink',
  listingMode: 'listingMode',
  isFree: 'isFree',
  categorySlug: 'category',
  isOnline: 'online',
  onlineUrl: 'online',
  coverImage: 'images',
  gallery: 'images',
  mediaAssets: 'images',
  description: 'description'
};

export interface EventEditSnapshot {
  title: string;
  description: string;
  performers: Array<{ name: string; artistId?: string | null }>;
  venueId: string | null;
  venueName: string | null;
  venueAddress?: string | null;
  citySlug: string | null;
  categorySlug: string | null;
  startDate: Date;
  endDate: Date;
  sessions?: Array<{ eventId?: string; startDate: Date; endDate: Date }>;
  externalLink: string | null;
  listingMode: string | null;
  isFree: boolean;
  isOnline: boolean;
  onlineUrl: string | null;
  coverImage: string | null;
  gallery: string[];
  mediaAssets: Record<string, unknown> | null;
}

export type EventEditPatch = Record<string, unknown>;

const fold = (s: string) =>
  s
    .toLocaleLowerCase('tr')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const digitsOf = (s: string) => (s.match(/\d+/g) ?? []).join('|');

export function levenshtein(a: string, b: string, cap = Infinity): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > cap) return rowMin;
    prev = cur;
  }
  return prev[b.length]!;
}

/** Başlık: küçük yazım düzeltmesi mi? (rakamlar aynı + düşük karakter farkı) */
export function isMinorTitleEdit(before: string, after: string): boolean {
  const a = fold(before);
  const b = fold(after);
  if (a === b) return true;
  if (digitsOf(a) !== digitsOf(b)) return false;
  const limit = Math.max(2, Math.floor(Math.max(a.length, b.length) * 0.1));
  return levenshtein(a, b, limit) <= limit;
}

function wordLcs(a: string[], b: string[]): number {
  // O(n*m) bellek yerine iki satır; 10.000 karakterlik metin ≈ 1500 kelime
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!);
    }
    prev = cur;
  }
  return prev[b.length]!;
}

/**
 * Açıklama: niteliği değiştirmeyen düzenleme mi? Rakamlar (tarih/saat/fiyat) aynı
 * kalmalı ve kelimelerin en fazla %10'u değişmeli; kelime içi küçük yazım düzeltmeleri
 * (≤2 karakter) değişiklik sayılmaz.
 */
export function isMinorDescriptionEdit(before: string, after: string): boolean {
  const a = fold(before);
  const b = fold(after);
  if (a === b) return true;
  if (digitsOf(a) !== digitsOf(b)) return false;
  const wa = a.split(' ');
  const wb = b.split(' ');
  if (Math.abs(wa.length - wb.length) > Math.max(3, Math.ceil(Math.max(wa.length, wb.length) * 0.1))) return false;
  // Aynı konumda ≤2 karakterlik yazım düzeltmesini eşit say
  const nb = wb.map((w, i) => (wa[i] && wa[i] !== w && levenshtein(wa[i]!, w, 2) <= 2 ? wa[i]! : w));
  const common = wordLcs(wa, nb);
  const changed = Math.max(wa.length, nb.length) - common;
  return changed <= Math.max(2, Math.floor(Math.max(wa.length, nb.length) * 0.1));
}

const sameSet = (a: string[], b: string[]) => {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((x) => sb.has(x));
};
// Aynı ismin sonradan sanatçı profiline bağlanması önemli değişiklik değildir
const performerKey = (p: { name: string; artistId?: string | null }) => fold(p.name);
const time = (d: unknown) => (d instanceof Date ? d.getTime() : new Date(String(d)).getTime());
const norm = (v: unknown) => (typeof v === 'string' ? v.trim() : v ?? null);

/** Patch içindeki gerçekten değişen önemli alanları bulur */
export function classifyEventEdit(current: EventEditSnapshot, patch: EventEditPatch): SignificantField[] {
  const out = new Set<SignificantField>();
  const has = (k: string) => Object.prototype.hasOwnProperty.call(patch, k) && patch[k] !== undefined;

  if (has('title') && !isMinorTitleEdit(current.title, String(patch.title))) out.add('title');
  if (has('description') && !isMinorDescriptionEdit(current.description, String(patch.description))) out.add('description');
  if (has('performers')) {
    const next = (patch.performers as EventEditSnapshot['performers']).map(performerKey);
    if (!sameSet(current.performers.map(performerKey), next)) out.add('performers');
  }
  if (has('venueId') && norm(patch.venueId) !== current.venueId) out.add('venue');
  if (has('venueName') && fold(String(patch.venueName ?? '')) !== fold(current.venueName ?? '')) out.add('venue');
  if (has('venueAddress') && fold(String(patch.venueAddress ?? '')) !== fold(current.venueAddress ?? '')) out.add('venue');
  if (has('citySlug') && patch.citySlug !== current.citySlug) out.add('city');
  if (has('categorySlug') && patch.categorySlug !== current.categorySlug) out.add('category');
  if (has('startDate') && time(patch.startDate) !== current.startDate.getTime()) out.add('dates');
  if (has('endDate') && time(patch.endDate) !== current.endDate.getTime()) out.add('dates');
  if (has('sessions')) {
    const cur = new Map((current.sessions ?? []).map((s) => [s.eventId ?? '', `${s.startDate.getTime()}-${s.endDate.getTime()}`]));
    const next = patch.sessions as Array<{ eventId?: string; startDate: string; endDate: string }>;
    const changed =
      next.length !== (current.sessions?.length ?? 0) ||
      next.some((s) => cur.get(s.eventId ?? '') !== `${time(s.startDate)}-${time(s.endDate)}`);
    if (changed) out.add('dates');
  }
  if (has('externalLink') && norm(patch.externalLink) !== current.externalLink) out.add('externalLink');
  if (has('listingMode') && patch.listingMode !== current.listingMode) out.add('listingMode');
  if (has('isFree') && Boolean(patch.isFree) !== current.isFree) out.add('isFree');
  if (has('isOnline') && Boolean(patch.isOnline) !== current.isOnline) out.add('online');
  if (has('onlineUrl') && (norm(patch.onlineUrl) || null) !== current.onlineUrl) out.add('online');
  if (has('coverImage') && norm(patch.coverImage) !== current.coverImage) out.add('images');
  if (has('gallery') && !sameSet(current.gallery, (patch.gallery as string[]) ?? [])) out.add('images');
  if (has('mediaAssets') && JSON.stringify(patch.mediaAssets ?? null) !== JSON.stringify(current.mediaAssets ?? null)) {
    out.add('images');
  }
  return SIGNIFICANT_FIELDS.filter((f) => out.has(f));
}

/** Patch'i canlıya uygulanacak ve revizyonda bekleyecek parçalara ayırır */
export function splitEventPatch(
  patch: EventEditPatch,
  significant: readonly SignificantField[]
): { livePatch: EventEditPatch; revisionPatch: EventEditPatch } {
  const sig = new Set(significant);
  const livePatch: EventEditPatch = {};
  const revisionPatch: EventEditPatch = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const field = PATCH_KEY_FIELD[k];
    // Önemli bir alan grubu değiştiyse o grubun tüm anahtarları birlikte bekler
    if (field && sig.has(field)) revisionPatch[k] = v;
    else livePatch[k] = v;
  }
  return { livePatch, revisionPatch };
}

/**
 * Canlı (yayında, onaylı) etkinlik mi? Yalnızca bu durumda önemli değişiklik revizyona
 * gider. Onaylı ama yayında olmayan (taslak/iptal) etkinlikte önemli değişiklik onayı
 * düşürür → yeniden yayın için onay kuyruğu zorunlu (moderasyon atlanamaz).
 */
export function editModerationMode(event: { status: string; approvedAt: Date | null }):
  | 'revision'
  | 'reset_approval'
  | 'direct' {
  if (!event.approvedAt) return 'direct';
  return event.status === 'published' ? 'revision' : 'reset_approval';
}

export function affectsTicketHolders(fields: readonly SignificantField[]): boolean {
  return fields.some((f) => HOLDER_IMPACT_FIELDS.includes(f));
}

export interface PendingRevision {
  patch: EventEditPatch;
  fields: SignificantField[];
  submittedAt: string;
  submittedBy: string;
  /** Onay anında satılmış bilet varsa duyuru zorunlu */
  holderImpact: boolean;
}

export interface ModerationLogEntry {
  at: string;
  by: string;
  action:
    | 'revision_submitted'
    | 'revision_approved'
    | 'revision_rejected'
    | 'approval_reset'
    | 'urgent_cancel'
    | 'urgent_postpone';
  fields?: SignificantField[];
  note?: string;
}

export const MODERATION_LOG_LIMIT = 50;

export function appendModerationLog(
  log: unknown,
  entry: ModerationLogEntry
): ModerationLogEntry[] {
  const arr = Array.isArray(log) ? (log as ModerationLogEntry[]) : [];
  return [...arr, entry].slice(-MODERATION_LOG_LIMIT);
}

/** Bekleyen revizyonla yeni revizyonu birleştirir (yeni değer önceliklidir) */
export function mergeRevision(existing: PendingRevision | null, next: PendingRevision): PendingRevision {
  if (!existing) return next;
  return {
    patch: { ...existing.patch, ...next.patch },
    fields: SIGNIFICANT_FIELDS.filter((f) => existing.fields.includes(f) || next.fields.includes(f)),
    submittedAt: next.submittedAt,
    submittedBy: next.submittedBy,
    holderImpact: existing.holderImpact || next.holderImpact
  };
}

export function readPendingRevision(seo: unknown): PendingRevision | null {
  if (!seo || typeof seo !== 'object' || Array.isArray(seo)) return null;
  const r = (seo as Record<string, unknown>).pendingRevision;
  if (!r || typeof r !== 'object') return null;
  const p = r as PendingRevision;
  return p.patch && Array.isArray(p.fields) ? p : null;
}
