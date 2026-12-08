import { describe, expect, it } from 'vitest';
import { resolveLocaleFromAcceptLanguage } from '@/lib/i18n/locale';

describe('resolveLocaleFromAcceptLanguage', () => {
  it('başlık yoksa (tarayıcı botları) sitenin birincil dili Türkçe', () => {
    expect(resolveLocaleFromAcceptLanguage(undefined)).toBe('tr');
    expect(resolveLocaleFromAcceptLanguage(null)).toBe('tr');
    expect(resolveLocaleFromAcceptLanguage('  ')).toBe('tr');
  });

  it('desteklenen diller q değerine göre seçilir', () => {
    expect(resolveLocaleFromAcceptLanguage('tr-TR,tr;q=0.9,en;q=0.8')).toBe('tr');
    expect(resolveLocaleFromAcceptLanguage('de-DE')).toBe('de');
    expect(resolveLocaleFromAcceptLanguage('en;q=0.5,ru;q=0.9')).toBe('ru');
  });

  it('desteklenmeyen diller İngilizceye düşer (davranış değişmedi)', () => {
    expect(resolveLocaleFromAcceptLanguage('fr-FR,ja;q=0.8')).toBe('en');
  });
});
