import { describe, expect, it } from 'vitest';
import { buildListHref, pageWindow, parseEnum, parsePage, parseQuery, rangeLabel, totalPages } from './list-params';

describe('admin liste parametreleri', () => {
  it('geçersiz sayfa 1 olur, üst sınır uygulanır', () => {
    expect(parsePage({ sayfa: '-3' })).toBe(1);
    expect(parsePage({ sayfa: 'abc' })).toBe(1);
    expect(parsePage({ sayfa: '4' })).toBe(4);
    expect(parsePage({ sayfa: '99999999' })).toBe(10000);
  });
  it('arama kırpılır ve uzunluk sınırlanır', () => {
    expect(parseQuery({ q: '  ali  ' })).toBe('ali');
    expect(parseQuery({ q: 'x'.repeat(500) })?.length).toBe(120);
    expect(parseQuery({ q: '   ' })).toBeUndefined();
  });
  it('beyaz liste dışı değer yok sayılır', () => {
    expect(parseEnum({ durum: 'published' }, 'durum', ['published', 'draft'] as const)).toBe('published');
    expect(parseEnum({ durum: "'; drop" }, 'durum', ['published'] as const)).toBeUndefined();
  });
  it('filtre değişince sayfa sıfırlanır, sayfa değişince filtre korunur', () => {
    const cur = { q: 'konser', durum: 'published', sayfa: '3' };
    expect(buildListHref('/admin/etkinlikler', cur, { durum: 'draft' })).toBe('/admin/etkinlikler?q=konser&durum=draft');
    expect(buildListHref('/admin/etkinlikler', cur, { sayfa: 4 })).toBe('/admin/etkinlikler?q=konser&durum=published&sayfa=4');
    expect(buildListHref('/admin/etkinlikler', cur, { sayfa: 1 })).toBe('/admin/etkinlikler?q=konser&durum=published');
    expect(buildListHref('/admin/etkinlikler', {}, {})).toBe('/admin/etkinlikler');
  });
  it('sayfa penceresi ve aralık', () => {
    expect(pageWindow(3)).toEqual({ skip: 50, take: 25 });
    expect(totalPages(0)).toBe(1);
    expect(totalPages(51)).toBe(3);
    expect(rangeLabel(2, 25, 132)).toBe('26–50 / 132');
    expect(rangeLabel(1, 0, 0)).toBe('0 / 0');
  });
});
