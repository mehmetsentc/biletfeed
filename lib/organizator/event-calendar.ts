/**
 * Etkinliklerim takvim görünümü — saf yardımcılar (İstanbul saat dilimi).
 * Kütüphane yok; ay ızgarası Pazartesi ile başlar.
 */

const TZ = 'Europe/Istanbul';
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MAX_SPAN_DAYS = 62;

export type MonthKey = { year: number; month: number }; // month: 1-12

/** Tarihin İstanbul'daki gün anahtarı: YYYY-MM-DD */
export function istanbulDayKey(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

export function parseMonthParam(value: string | null | undefined, now = new Date()): MonthKey {
  const m = value ? MONTH_RE.exec(value) : null;
  if (m) return { year: Number(m[1]), month: Number(m[2]) };
  const [y, mo] = istanbulDayKey(now).split('-');
  return { year: Number(y), month: Number(mo) };
}

export function formatMonthParam({ year, month }: MonthKey): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function shiftMonth({ year, month }: MonthKey, delta: number): MonthKey {
  const idx = year * 12 + (month - 1) + delta;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

function dayKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export type CalendarCell = { key: string; day: number; inMonth: boolean };

/** 6x7 değil, gereken kadar hafta (4–6) — Pazartesi başlangıçlı */
export function buildMonthGrid({ year, month }: MonthKey): CalendarCell[] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // Pzt=0
  const cells: CalendarCell[] = [];
  const prev = shiftMonth({ year, month }, -1);
  const prevDays = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
  for (let i = lead - 1; i >= 0; i--) {
    const d = prevDays - i;
    cells.push({ key: dayKey(prev.year, prev.month, d), day: d, inMonth: false });
  }
  for (let d = 1; d <= daysInMonth; d++) cells.push({ key: dayKey(year, month, d), day: d, inMonth: true });
  const next = shiftMonth({ year, month }, 1);
  let d = 1;
  while (cells.length % 7 !== 0) {
    cells.push({ key: dayKey(next.year, next.month, d), day: d, inMonth: false });
    d++;
  }
  return cells;
}

/**
 * Etkinlikleri gün anahtarlarına dağıtır. Çok günlü etkinlik her güne
 * eklenir (en fazla 62 gün; bozuk/aşırı uzun aralıklar takvimi doldurmasın).
 */
export function groupEventsByDay<T extends { id: string; startDate: string; endDate: string }>(
  events: readonly T[],
  visibleKeys: ReadonlySet<string>
): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const e of events) {
    const start = new Date(e.startDate);
    const end = new Date(e.endDate);
    if (Number.isNaN(start.getTime())) continue;
    const last = Number.isNaN(end.getTime()) || end < start ? start : end;
    let cursor = new Date(start);
    const seen = new Set<string>();
    for (let i = 0; i < MAX_SPAN_DAYS; i++) {
      const key = istanbulDayKey(cursor);
      if (!seen.has(key)) {
        seen.add(key);
        if (visibleKeys.has(key)) {
          const list = out.get(key) ?? [];
          list.push(e);
          out.set(key, list);
        }
      }
      if (key === istanbulDayKey(last)) break;
      cursor = new Date(cursor.getTime() + 86_400_000);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.startDate.localeCompare(b.startDate));
  return out;
}

export const EVENT_VIEWS = ['liste', 'kart', 'takvim'] as const;
export type EventView = (typeof EVENT_VIEWS)[number];

export function parseEventView(value: string | null | undefined): EventView {
  return (EVENT_VIEWS as readonly string[]).includes(value ?? '') ? (value as EventView) : 'liste';
}
