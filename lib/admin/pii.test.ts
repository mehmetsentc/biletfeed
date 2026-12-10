import { describe, expect, it } from 'vitest';
import { maskDisplayName, maskEmail } from './pii';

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
