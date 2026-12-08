import { describe, expect, it } from 'vitest';
import { scoreEditorialScope } from '@/lib/feed/scope';

describe('editoryal kapsam ön filtresi', () => {
  it('konser/festival haberini kapsamda sayar', () => {
    const r = scoreEditorialScope({ title: 'Duman İstanbul konseri için yeni tarih açıkladı', snippet: 'Grup turne kapsamında sahne alacak.' });
    expect(r.verdict).toBe('in_scope');
    expect(r.categories).toContain('konser');
  });

  it('elektronik müzik / DJ haberini yakalar ama "djokovic" eşleşmez', () => {
    expect(scoreEditorialScope({ title: 'Boiler Room İstanbul DJ kadrosu açıklandı', snippet: 'Techno gecesi' }).categories).toContain('elektronik');
    expect(scoreEditorialScope({ title: 'Djokovic finale yükseldi', snippet: 'tenis' }).verdict).toBe('out_of_scope');
  });

  it('genel siyaset ve ekonomiyi kapsam dışı bırakır', () => {
    expect(scoreEditorialScope({ title: 'Merkez Bankası faiz kararını açıkladı', snippet: 'Enflasyon beklentisi' }).verdict).toBe('out_of_scope');
    expect(scoreEditorialScope({ title: 'AK Parti kongresi yapıldı', snippet: 'Seçim takvimi konuşuldu' }).verdict).not.toBe('in_scope');
  });

  it('eğlence bağlantılı suç/asayiş haberi belirsiz olarak AI analizine gider', () => {
    const r = scoreEditorialScope({ title: 'Ünlü şarkıcının konseri sonrası gözaltı', snippet: 'Konser alanında olay' });
    expect(r.verdict).toBe('uncertain');
  });

  it('sinyal yoksa kapsam dışı', () => {
    expect(scoreEditorialScope({ title: 'Hava durumu: yarın yağmur bekleniyor' }).verdict).toBe('out_of_scope');
  });

  it('iptal/erteleme kategorisi', () => {
    expect(scoreEditorialScope({ title: 'Festival kötü hava nedeniyle ertelendi' }).categories).toContain('iptal-erteleme');
  });
});

describe('kapsam → kategori eşlemesi', () => {
  it('her kapsam kategorisinin hem bölüm hem varsayılan kategori karşılığı var', async () => {
    const { SCOPE_TO_DEFAULT_CATEGORY, SCOPE_TO_FEED_SECTION } = await import('./scope');
    const { DEFAULT_FEED_CATEGORIES } = await import('./constants');
    const defaults = new Set<string>(DEFAULT_FEED_CATEGORIES.map((c) => c.slug));
    for (const key of Object.keys(SCOPE_TO_FEED_SECTION)) {
      expect(defaults.has(SCOPE_TO_DEFAULT_CATEGORY[key as keyof typeof SCOPE_TO_DEFAULT_CATEGORY])).toBe(true);
    }
  });
});
