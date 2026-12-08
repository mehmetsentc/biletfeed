/**
 * Etkinlik zaman sınıflandırması (GÖREV 06.3) — saf, istemci+sunucu.
 *
 * Bir etkinlik başlangıcı geçmiş olsa da bitişi gelecekteyse "devam ediyor"dur
 * (ör. aylar süren sergi). Gerçek bitiş geçmişse yaklaşan/devam eden olarak
 * GÖSTERİLMEZ. Gün hesapları Europe/Istanbul (UTC+3, yaz saati yok).
 */

export type EventPhase = 'upcoming' | 'ongoing' | 'ended';
export type EventShape = 'single' | 'multi_day' | 'long_running';

export interface EventTiming {
  phase: EventPhase;
  shape: EventShape;
  /** İstanbul takvim günü sayısı (başlangıç ve bitiş dahil) */
  days: number;
}

const IST_OFFSET_MS = 3 * 3600_000;
const DAY_MS = 86400_000;
/** Bu süreden uzun etkinlik "uzun süreli" (sergi, sezon) sayılır */
export const LONG_RUNNING_DAYS = 8;

function istanbulDayIndex(d: Date): number {
  return Math.floor((d.getTime() + IST_OFFSET_MS) / DAY_MS);
}

export function classifyEventTiming(start: Date, end: Date | null | undefined, now: Date = new Date()): EventTiming {
  const realEnd = end && end.getTime() >= start.getTime() ? end : start;
  const days = istanbulDayIndex(realEnd) - istanbulDayIndex(start) + 1;
  const shape: EventShape = days <= 1 ? 'single' : days >= LONG_RUNNING_DAYS ? 'long_running' : 'multi_day';
  let phase: EventPhase;
  if (now.getTime() < start.getTime()) phase = 'upcoming';
  else if (now.getTime() <= realEnd.getTime()) phase = 'ongoing';
  else phase = 'ended';
  return { phase, shape, days };
}

/** Listelerde görünmeli mi: yaklaşan veya devam eden (bitişi geçmemiş) */
export function isListable(start: Date, end: Date | null | undefined, now: Date = new Date()): boolean {
  return classifyEventTiming(start, end, now).phase !== 'ended';
}

/**
 * Prisma `where` parçası: bitmemiş etkinlikler. Bitiş başlangıçtan önce/eşitse
 * başlangıç kullanılır; bu yüzden iki koşul OR ile birleşir.
 */
export function notEndedWhere(now: Date = new Date()) {
  return { OR: [{ endDate: { gte: now } }, { startDate: { gte: now } }] };
}
