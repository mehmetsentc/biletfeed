import { describe, expect, it } from 'vitest';
import { publishedWithImageWhere } from '@/lib/services/feed';

/**
 * GÖREV 07.2 regresyonu: herkese açık kapı nesnesi çağıranlar tarafından yayılıp kendi
 * `OR`/`AND` anahtarlarıyla birleştiriliyor (arama, kategori, ilgili haber). Üst düzey OR/AND
 * olursa ezilir ve incelemedeki haberler sızar.
 */
describe('publishedWithImageWhere', () => {
  it('üst düzey OR / AND anahtarı içermez; durum kısıtı korunur', () => {
    const w = publishedWithImageWhere(new Date('2026-12-08T00:00:00Z')) as Record<string, unknown>;
    expect(w).not.toHaveProperty('OR');
    expect(w).not.toHaveProperty('AND');
    expect(w.status).toEqual({ in: ['published', 'scheduled'] });
    const merged = { ...w, OR: [{ title: { contains: 'x' } }] } as Record<string, unknown>;
    expect(merged.status).toEqual({ in: ['published', 'scheduled'] });
    expect(merged.deletedAt).toBeNull();
  });
});
