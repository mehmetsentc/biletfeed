/**
 * Kullanıcı tarafı keşif ön ayarları (GÖREV 06.2).
 *
 * Tüm tarih hesapları Europe/Istanbul takvim gününe göredir (tarayıcı veya
 * sunucu saat dilimi ne olursa olsun). Ön ayarlar diğer filtrelerle (şehir,
 * kategori, fiyat, arama) birlikte uygulanır. Saf fonksiyonlar — istemci ve
 * sunucuda kullanılabilir. Demo etkinlik üretmez.
 */

export const DISCOVERY_TZ = 'Europe/Istanbul';

export type DiscoveryPresetId =
  | 'bugun'
  | 'yarin'
  | 'bu-hafta'
  | 'hafta-sonu'
  | 'bu-ay'
  | 'yaklasan'
  | 'sehrimde'
  | 'yeni-eklenenler'
  | 'ucretsiz'
  | 'konserler'
  | 'festivaller'
  | 'elektronik-muzik'
  | 'gece-hayati'
  | 'tiyatro'
  | 'stand-up'
  | 'kultur-sanat';

export interface PresetEvent {
  startDate: string;
  endDate?: string;
  categorySlug: string;
  eventType?: string;
  isFree: boolean;
  citySlug: string;
  title: string;
  tags?: string[];
  /** Yayına alınma / oluşturulma zamanı (ISO) */
  createdAt?: string;
}

export interface PresetContext {
  now: Date;
  /** Kullanıcının seçili şehri ("Şehrimdeki") */
  userCitySlug?: string | null;
}

export interface DiscoveryPreset {
  id: DiscoveryPresetId;
  label: string;
  group: 'zaman' | 'tur' | 'diger';
}

export const DISCOVERY_PRESETS: readonly DiscoveryPreset[] = [
  { id: 'bugun', label: 'Bugün', group: 'zaman' },
  { id: 'yarin', label: 'Yarın', group: 'zaman' },
  { id: 'bu-hafta', label: 'Bu Hafta', group: 'zaman' },
  { id: 'hafta-sonu', label: 'Hafta Sonu', group: 'zaman' },
  { id: 'bu-ay', label: 'Bu Ay', group: 'zaman' },
  { id: 'yaklasan', label: 'Yaklaşan', group: 'zaman' },
  { id: 'sehrimde', label: 'Şehrimdeki', group: 'diger' },
  { id: 'yeni-eklenenler', label: 'Yeni Eklenenler', group: 'diger' },
  { id: 'ucretsiz', label: 'Ücretsiz', group: 'diger' },
  { id: 'konserler', label: 'Konserler', group: 'tur' },
  { id: 'festivaller', label: 'Festivaller', group: 'tur' },
  { id: 'elektronik-muzik', label: 'Elektronik Müzik', group: 'tur' },
  { id: 'gece-hayati', label: 'Gece Hayatı', group: 'tur' },
  { id: 'tiyatro', label: 'Tiyatro', group: 'tur' },
  { id: 'stand-up', label: 'Stand-up', group: 'tur' },
  { id: 'kultur-sanat', label: 'Kültür ve Sanat', group: 'tur' }
];

export function isDiscoveryPresetId(v: string | null | undefined): v is DiscoveryPresetId {
  return !!v && DISCOVERY_PRESETS.some((p) => p.id === v);
}

/** İstanbul takvim günü: "YYYY-MM-DD" */
export function istanbulDayKey(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: DISCOVERY_TZ });
}

/** İstanbul'da haftanın günü (0=Pazar … 6=Cumartesi) */
export function istanbulWeekday(d: Date): number {
  const name = d.toLocaleDateString('en-US', { timeZone: DISCOVERY_TZ, weekday: 'short' });
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
}

function addDaysKey(key: string, days: number): string {
  // Gün anahtarı üzerinde UTC aritmetiği (DST'den bağımsız; Türkiye'de DST yok)
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** [başlangıç, bitiş] gün anahtarları (dahil) */
export function presetDayRange(id: DiscoveryPresetId, now: Date): [string, string] | null {
  const today = istanbulDayKey(now);
  const wd = istanbulWeekday(now);
  switch (id) {
    case 'bugun':
      return [today, today];
    case 'yarin': {
      const t = addDaysKey(today, 1);
      return [t, t];
    }
    case 'bu-hafta': {
      // Bugünden bu Pazar'a kadar (Pazartesi başlangıçlı hafta)
      const toSunday = (7 - wd) % 7;
      return [today, addDaysKey(today, toSunday)];
    }
    case 'hafta-sonu': {
      if (wd === 0) return [today, today]; // Pazar: yalnız bugün
      if (wd === 6) return [today, addDaysKey(today, 1)];
      const toSat = 6 - wd;
      return [addDaysKey(today, toSat), addDaysKey(today, toSat + 1)];
    }
    case 'bu-ay': {
      const [y, m] = today.split('-').map(Number) as [number, number];
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return [today, `${today.slice(0, 8)}${String(last).padStart(2, '0')}`];
    }
    case 'yaklasan':
      return [today, addDaysKey(today, 30)];
    default:
      return null;
  }
}

function overlapsDays(ev: PresetEvent, [from, to]: [string, string]): boolean {
  const start = istanbulDayKey(new Date(ev.startDate));
  const end = ev.endDate ? istanbulDayKey(new Date(ev.endDate)) : start;
  // Çok günlü etkinlik (festival) aralıkla kesişiyorsa dahil
  return start <= to && end >= from;
}

const norm = (s: string) =>
  s
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i');

function textOf(ev: PresetEvent): string {
  return norm(`${ev.title} ${(ev.tags ?? []).join(' ')}`);
}

const ELECTRONIC = /\b(elektronik|electronic|techno|tekno|house|trance|edm|dj|rave|drum ?(and|&|n) ?bass|dnb)\b/;
// Türkçe ekler için kök eşleşmesi (gecesi, partisi, balesi …): yalnız baştan sınır
const NIGHTLIFE = /\b(gece|night|club|kulup|parti|party|afterparty|rave)/;
const STANDUP = /\b(stand ?-?up|standup|komedi|comedy|dogaclama|improv)/;
const CULTURE = /\b(sergi|muze|opera|bale|klasik muzik|senfoni|orkestra|resital|sanat|edebiyat|soylesi|sinema)/;

/** Etkinlik ön ayara uyuyor mu? */
export function matchesDiscoveryPreset(ev: PresetEvent, id: DiscoveryPresetId, ctx: PresetContext): boolean {
  const range = presetDayRange(id, ctx.now);
  if (range) return overlapsDays(ev, range);
  const text = textOf(ev);
  switch (id) {
    case 'sehrimde':
      return !!ctx.userCitySlug && ev.citySlug === ctx.userCitySlug;
    case 'yeni-eklenenler': {
      if (!ev.createdAt) return false;
      return ctx.now.getTime() - new Date(ev.createdAt).getTime() <= 7 * 86400_000;
    }
    case 'ucretsiz':
      return ev.isFree;
    case 'konserler':
      return ev.categorySlug === 'muzik' || ev.eventType === 'concert';
    case 'festivaller':
      return ev.categorySlug === 'festival' || ev.eventType === 'festival' || /\bfestival/.test(text);
    case 'elektronik-muzik':
      return ELECTRONIC.test(text);
    case 'gece-hayati':
      return ev.categorySlug === 'party' || NIGHTLIFE.test(text);
    case 'tiyatro':
      return ev.categorySlug === 'tiyatro' || ev.eventType === 'theater';
    case 'stand-up':
      return ev.categorySlug === 'komedi' || STANDUP.test(text);
    case 'kultur-sanat':
      return ['sanat', 'tiyatro', 'kultur', 'kultur-sanat'].includes(ev.categorySlug) || CULTURE.test(text);
    default:
      return true;
  }
}

/** Birden çok ön ayar: hepsi birlikte (VE) uygulanır — ör. Bu Hafta + Konserler */
export function matchesAllPresets(ev: PresetEvent, ids: readonly DiscoveryPresetId[], ctx: PresetContext): boolean {
  return ids.every((id) => matchesDiscoveryPreset(ev, id, ctx));
}
