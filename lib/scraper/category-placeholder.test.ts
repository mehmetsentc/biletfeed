import { describe, expect, it } from 'vitest';
import { BRAND_PLACEHOLDER_IMAGE, pickCategoryPlaceholder } from './sync';

describe('pickCategoryPlaceholder (lisanssız kaynak görseli yerine)', () => {
  it('kategoriye atanmış BiletFeed görselini kullanır', () => {
    expect(pickCategoryPlaceholder('/images/kategoriler/sergi.jpg')).toBe('/images/kategoriler/sergi.jpg');
    expect(pickCategoryPlaceholder('https://firebasestorage.googleapis.com/v0/b/x/o/k.jpg')).toBe(
      'https://firebasestorage.googleapis.com/v0/b/x/o/k.jpg'
    );
  });
  it('dış alan adlı veya boş görselde marka görseline düşer', () => {
    expect(pickCategoryPlaceholder('https://kultursanat.izmir.bel.tr/afis.jpg')).toBe(BRAND_PLACEHOLDER_IMAGE);
    expect(pickCategoryPlaceholder(null)).toBe(BRAND_PLACEHOLDER_IMAGE);
    expect(pickCategoryPlaceholder('  ')).toBe(BRAND_PLACEHOLDER_IMAGE);
  });
});
