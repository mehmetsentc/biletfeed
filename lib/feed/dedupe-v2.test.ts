import { describe, expect, it } from 'vitest';
import { canonicalizeUrl, classifyStoryRelation, detectUpdateSignals, normalizeTitle } from '@/lib/feed/dedupe';

const d = new Date('2026-12-01T10:00:00Z');

describe('kanonik URL ve başlık', () => {
  it('izleme parametreleri, www, amp ve sondaki eğik çizgi aynı anahtara iner', () => {
    const a = canonicalizeUrl('https://www.site.com/haber/abc/?utm_source=x&fbclid=1#top');
    const b = canonicalizeUrl('http://site.com/haber/abc/amp');
    expect(a).toBe('site.com/haber/abc');
    expect(b).toBe('site.com/haber/abc');
    expect(canonicalizeUrl('https://site.com/x?id=5&utm_medium=y')).toBe('site.com/x?id=5');
    expect(canonicalizeUrl('javascript:alert(1)')).toBeNull();
  });

  it('başlık normalizasyonu Türkçe karakter ve noktalamaya dayanıklı', () => {
    expect(normalizeTitle('Şebnem Ferah: İzmir’de Konser!')).toBe(normalizeTitle('sebnem ferah izmirde konser'));
  });
});

describe('haber ilişkisi', () => {
  const existing = [
    { id: 'p1', title: 'Gaerea nisanda Türkiye’de üç konser verecek', artistName: 'Gaerea', date: d, canonicalUrl: 'a.com/gaerea' }
  ];

  it('aynı kanonik URL kesin tekrar', () => {
    const r = classifyStoryRelation({ id: 'c', title: 'Tamamen farklı başlık', date: d, canonicalUrl: 'a.com/gaerea' }, existing);
    expect(r).toEqual({ kind: 'duplicate', of: 'p1', by: 'canonical_url' });
  });

  it('aynı olay + erteleme sinyali güncelleme sayılır', () => {
    const r = classifyStoryRelation({ id: 'c', title: 'Gaerea Türkiye konserleri ertelendi', artistName: 'Gaerea', date: d, canonicalUrl: 'b.com/x' }, existing);
    expect(r.kind).toBe('update');
  });

  it('aynı olay, yeni sinyal yoksa tekrar', () => {
    const r = classifyStoryRelation({ id: 'c', title: 'Gaerea nisan ayında Türkiye’de 3 konser verecek', artistName: 'Gaerea', date: d, canonicalUrl: 'c.com/y' }, existing);
    expect(r.kind).toBe('duplicate');
  });

  it('farklı haber yeni', () => {
    const r = classifyStoryRelation({ id: 'c', title: 'Zeytinli Rock Festivali kadrosu açıklandı', date: d, canonicalUrl: 'd.com/z' }, existing);
    expect(r.kind).toBe('new');
  });

  it('güncelleme sinyalleri', () => {
    expect(detectUpdateSignals('Konser iptal edildi, yeni tarih açıklanacak')).toEqual(expect.arrayContaining(['iptal', 'yeni tarih']));
  });
});
