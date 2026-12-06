import { describe, expect, it } from 'vitest';
import { isSameStory, pickUniqueStories, titleSimilarity } from './dedupe';

const d = (iso: string) => new Date(iso);

describe('feed dedupe', () => {
  it('Türkçe ekleri farklı aynı başlığı benzer bulur', () => {
    expect(
      titleSimilarity(
        "Elif Sanchez'den yeni EP: Live in Athens tüm dijital platformlarda",
        "Elif Sanchez'in yeni EP'si Live in Athens yayında"
      )
    ).toBeGreaterThanOrEqual(0.5);
  });

  it('farklı haberleri benzer bulmaz', () => {
    expect(
      titleSimilarity('Mero Bodrum Alora Beach Club’da sahne alıyor', 'Celestry 2027 Windsor’da yaz festivali')
    ).toBeLessThan(0.2);
  });

  it('aynı sanatçı kısa sürede = aynı haber', () => {
    expect(
      isSameStory(
        { id: 'a', title: "Gaerea Nisan'da Türkiye ve Yunanistan'da üç konser verecek", artistName: 'Gaerea', date: d('2026-12-01') },
        { id: 'b', title: '2026 baharında Yunanistan ve Türkiye’de sahne alacak', artistName: 'GAEREA', date: d('2026-12-03') }
      )
    ).toBe(true);
  });

  it('aynı sanatçı uzun aralıkla = farklı haber', () => {
    expect(
      isSameStory(
        { id: 'a', title: 'Tarkan yeni albümünü duyurdu', artistName: 'Tarkan', date: d('2026-11-01') },
        { id: 'b', title: 'Tarkan İstanbul konser tarihlerini açıkladı', artistName: 'Tarkan', date: d('2026-12-01') }
      )
    ).toBe(false);
  });

  it('mevcut yayınlarla ve kendi içinde tekrarları eler, sırayı korur', () => {
    const existing = [{ id: 'p1', title: 'Gaerea Türkiye konserleri açıklandı', artistName: 'Gaerea', date: d('2026-12-02') }];
    const candidates = [
      { id: 'c1', title: 'Gaerea İstanbul’a geliyor', artistName: 'Gaerea', date: d('2026-12-03') },
      { id: 'c2', title: "Elif Sanchez'den yeni EP Live in Athens", artistName: 'Elif Sanchez', date: d('2026-12-03') },
      { id: 'c3', title: "Elif Sanchez'in yeni EP'si Live in Athens yayında", artistName: null, date: d('2026-12-03') },
      { id: 'c4', title: 'Celestry 2027 Windsor yaz festivali', artistName: null, date: d('2026-12-03') }
    ];
    const { unique, duplicates } = pickUniqueStories(candidates, existing);
    expect(unique.map((u) => u.id)).toEqual(['c2', 'c4']);
    expect(duplicates.map((x) => [x.item.id, x.duplicateOf])).toEqual([
      ['c1', 'p1'],
      ['c3', 'c2']
    ]);
  });
});
