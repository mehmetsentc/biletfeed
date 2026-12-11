/**
 * GÖREV 03 — Mutabakat iş günü (Europe/Istanbul).
 *
 * iyzico raporlama API'si gün parametresini `YYYY-MM-DD`, işlem zamanını
 * `YYYY-MM-DD HH:mm:ss` olarak verir; resmi doküman saat dilimini BELİRTMEZ.
 * iyzico Türkiye'de çalıştığı için sağlayıcı gününün Europe/Istanbul olduğu
 * VARSAYILIR (sandbox'ta doğrulanmalı). Gün sınırı riskine karşı:
 *  - günlük çalıştırma son N günü yeniden işler (geç gelen işlemler),
 *  - "yerelde var, sağlayıcıda yok" bulgusu tarihten bağımsız eşleştirilir ve
 *    yazılmadan önce işlem detay sorgusu ile teyit edilir.
 */
export const RECON_TIME_ZONE = 'Europe/Istanbul';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isBusinessDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Bir anın İstanbul takvim günü */
export function istanbulDate(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: RECON_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Takvim günü aritmetiği (saat dilimi bağımsız) */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** from..to dahil, artan sırada */
export function enumerateDates(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** İstanbul gününün UTC aralığı [start, end) — yaz saati olsa da doğru */
export function istanbulDayRange(date: string): { start: Date; end: Date } {
  return { start: istanbulMidnight(date), end: istanbulMidnight(addDays(date, 1)) };
}

function istanbulMidnight(date: string): Date {
  // İlk tahmin: UTC gece yarısı; İstanbul ofsetini o an için hesaplayıp düzelt.
  const guess = new Date(`${date}T00:00:00Z`);
  const offsetMin = tzOffsetMinutes(guess);
  return new Date(guess.getTime() - offsetMin * 60_000);
}

function tzOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: RECON_TIME_ZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** Sağlayıcı yerel zaman metninden iş günü ("2025-07-14 14:48:24" → "2025-07-14") */
export function providerBusinessDate(transactionDate: string | null | undefined, fallback: string): string {
  const d = (transactionDate ?? '').slice(0, 10);
  return isBusinessDate(d) ? d : fallback;
}
