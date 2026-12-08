import { describe, expect, it } from 'vitest';
import { matchArtists } from '@/lib/feed/entity-match';

const artists = [
  { id: 'a1', name: 'Mor ve Ötesi' },
  { id: 'a2', name: 'Sezen Aksu' },
  { id: 'a3', name: 'Atlas' },
  { id: 'a4', name: 'ATLAS' },
  { id: 'a5', name: 'Duman' }
];

describe('sanatçı eşleşmesi', () => {
  it('kesin ve tekil ad bağlanır', () => {
    expect(matchArtists({ artistName: 'Sezen Aksu', title: 'Konser' }, artists).linked).toEqual(['a2']);
  });

  it('aynı adı taşıyan birden çok sanatçı bağlanmaz (belirsiz)', () => {
    const r = matchArtists({ artistName: 'Atlas', title: 'Atlas yeni albüm' }, artists);
    expect(r.linked).toEqual([]);
    expect(r.ambiguous).toContain('Atlas');
  });

  it('bulanık benzerlikle bağlantı yapılmaz', () => {
    expect(matchArtists({ artistName: 'Sezen Aksü Band', title: 'x' }, artists).linked).toEqual([]);
  });

  it('başlıkta geçen tekil ad yalnızca öneri olur', () => {
    const r = matchArtists({ artistName: null, title: 'Duman yeni turnesini açıkladı' }, artists);
    expect(r.linked).toEqual([]);
    expect(r.suggested).toEqual(['a5']);
  });

  it('çoklu sanatçı adı ayrıştırılır', () => {
    expect(matchArtists({ artistName: 'Sezen Aksu & Duman', title: 'x' }, artists).linked.sort()).toEqual(['a2', 'a5']);
  });
});
