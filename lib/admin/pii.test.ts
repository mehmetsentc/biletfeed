import { describe, expect, it } from 'vitest';
import { maskDisplayName, maskEmail, maskIban, maskPhone } from './pii';

describe('maskEmail', () => {
  it('yerel kısmı gizler, alan adını korur', () => {
    expect(maskEmail('ayse.yilmaz@example.com')).toBe('a•••@example.com');
  });
  it('geçersiz veya boş değer', () => {
    expect(maskEmail('')).toBe('—');
    expect(maskEmail(null)).toBe('—');
    expect(maskEmail('noat')).toBe('•••');
    expect(maskEmail('@x.com')).toBe('•••');
  });
});

describe('maskDisplayName', () => {
  it('e-postadan türetilmiş adı maskeler', () => {
    expect(maskDisplayName('ayse.yilmaz', 'ayse.yilmaz@example.com')).toBe('a•••');
    expect(maskDisplayName('ali+test', 'ali+test@example.com')).toBe('a•••');
    expect(maskDisplayName('x@y.com', 'z@example.com')).toBe('•••');
  });
  it('gerçek adı korur', () => {
    expect(maskDisplayName('Ayşe Yılmaz', 'ayse.yilmaz@example.com')).toBe('Ayşe Yılmaz');
    expect(maskDisplayName('', 'a@b.com')).toBe('—');
  });
});


describe('maskIban / maskPhone', () => {
  it('IBAN yalnız ülke kodu ve son 4 hane gösterir', () => {
    const m = maskIban('TR33 0006 1005 1978 6457 8413 26');
    expect(m).toBe('TR•• •••• 1326');
    expect(m).not.toContain('0006');
  });
  it('kısa veya boş IBAN tamamen gizlenir', () => {
    expect(maskIban('')).toBe('•••');
  });
  it('telefon yalnız son 2 hane gösterir', () => {
    expect(maskPhone('+90 532 123 45 67')).toBe('••• 67');
    expect(maskPhone(null)).toBe('—');
  });
});

describe('ibanForViewer', () => {
  it('yetki yoksa maskeli, yetki varsa tam IBAN', async () => {
    const { ibanForViewer } = await import('./pii');
    const iban = 'TR330006100519786457841326';
    expect(ibanForViewer(iban, false)).not.toContain('0519786457');
    expect(ibanForViewer(iban, false)).toMatch(/1326$/);
    expect(ibanForViewer(iban, true)).toBe(iban);
    expect(ibanForViewer(null, false)).toBeNull();
  });
});
