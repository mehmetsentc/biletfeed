/** GÖREV 02.1 — kuruş (minor unit) yardımcıları: Float toplama yok. */
import { describe, expect, it } from 'vitest';
import { formatMinor, minorToNumber, stripTrailingZeros, sumMinor, toMinor, toMinorStrict } from './money';

describe('money (kuruş)', () => {
  it('Float hatası olan değerleri doğru kuruşa çevirir', () => {
    expect(toMinor(0.1 + 0.2)).toBe(30);
    expect(toMinor(19.99)).toBe(1999);
    expect(toMinor(1.005)).toBe(101); // yarım yukarı (3. hane)
    expect(toMinor('49.99')).toBe(4999);
    expect(toMinor('100')).toBe(10000);
    expect(toMinor(-12.5)).toBe(-1250);
  });

  it('geçersiz tutar → null / strict hata', () => {
    expect(toMinor(null)).toBeNull();
    expect(toMinor('')).toBeNull();
    expect(toMinor('12,50')).toBeNull();
    expect(toMinor('abc')).toBeNull();
    expect(toMinor(Number.NaN)).toBeNull();
    expect(() => toMinorStrict('x')).toThrow();
  });

  it('formatMinor PSP isteği için iki haneli metin üretir', () => {
    expect(formatMinor(10000)).toBe('100.00');
    expect(formatMinor(1999)).toBe('19.99');
    expect(formatMinor(5)).toBe('0.05');
    expect(formatMinor(-1250)).toBe('-12.50');
    expect(minorToNumber(4999)).toBe(49.99);
  });

  it('kuruş toplamı tam sayıdır (Float birikimi yok)', () => {
    const parts = Array.from({ length: 10 }, () => toMinorStrict(0.1));
    expect(sumMinor(parts)).toBe(100);
  });

  it('imza için ardıl sıfırlar atılır (resmi doküman örnekleri)', () => {
    expect(stripTrailingZeros('50.00')).toBe('50');
    expect(stripTrailingZeros('10.50')).toBe('10.5');
    expect(stripTrailingZeros(1.2)).toBe('1.2');
    expect(stripTrailingZeros('100')).toBe('100');
  });
});
