/**
 * GÖREV 02.1 — Para hesapları kuruş (minor unit, tam sayı) ile yapılır.
 * Mevcut tablolarda tutarlar Float (bilinen teknik borç); okurken bir kez
 * kuruşa çevrilir, toplama/çıkarma/karşılaştırma tam sayıda yapılır, PSP'ye
 * giderken metne çevrilir. Asla Float toplama yapılmaz.
 */

/** TL (Float veya ondalık metin) → kuruş. Geçersizse null. */
export function toMinor(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const s = typeof value === 'number' ? value.toFixed(6) : String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const negative = s.startsWith('-');
  const [intPart, fracPart = ''] = s.replace('-', '').split('.');
  const frac = (fracPart + '000').slice(0, 3); // 3. hane yuvarlama için
  let minor = Number(intPart) * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) minor += 1;
  if (!Number.isSafeInteger(minor)) return null;
  return negative ? -minor : minor;
}

/** toMinor; geçersiz değerde hata fırlatır (DB'den gelen zorunlu tutarlar) */
export function toMinorStrict(value: number | string): number {
  const m = toMinor(value);
  if (m === null) throw new Error(`Geçersiz tutar: ${String(value)}`);
  return m;
}

/** Kuruş → "123.45" (PSP isteği, gösterim) */
export function formatMinor(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minor));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Kuruş → TL sayı (yalnızca mevcut Float alanlarına yazarken) */
export function minorToNumber(minor: number): number {
  return Number(formatMinor(minor));
}

export function sumMinor(values: Iterable<number>): number {
  let total = 0;
  for (const v of values) total += v;
  return total;
}

/**
 * iyzico imza doğrulaması için "ardıl sıfırsız" fiyat metni
 * (resmi doküman: "50.00" → "50", "10.50" → "10.5").
 */
export function stripTrailingZeros(value: number | string): string {
  const s = typeof value === 'number' ? String(value) : value.trim();
  if (!s.includes('.')) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '');
}
