import { describe, expect, it } from 'vitest';
import { maskEmail } from './pii';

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
