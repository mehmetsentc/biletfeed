import { describe, expect, it } from 'vitest';
import { toPublicSocialLinks } from './public-profile';

describe('toPublicSocialLinks', () => {
  it('instagram kullanıcı adını profil bağlantısına çevirir', () => {
    expect(toPublicSocialLinks({ instagram: '@biletfeed' })).toEqual([
      { kind: 'instagram', label: 'Instagram', href: 'https://www.instagram.com/biletfeed' }
    ]);
  });
  it('website https\'e yükseltilir, sıralama sabit', () => {
    const r = toPublicSocialLinks({ instagram: 'x_y', website: 'ornek.com' });
    expect(r.map((l) => l.kind)).toEqual(['website', 'instagram']);
    expect(r[0].href).toBe('https://ornek.com/');
  });
  it('tehlikeli şema ve bilinmeyen anahtarlar atılır', () => {
    expect(
      toPublicSocialLinks({ website: 'javascript:alert(1)', iban: 'TR00', taxNumber: '123' })
    ).toEqual([]);
  });
  it('geçersiz girdi', () => {
    expect(toPublicSocialLinks(null)).toEqual([]);
    expect(toPublicSocialLinks(['a'])).toEqual([]);
    expect(toPublicSocialLinks({ website: 'localhost' })).toEqual([]);
  });
});
