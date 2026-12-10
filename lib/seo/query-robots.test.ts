import { describe, expect, it } from 'vitest';
import { hasFilterQuery, withFilterRobots } from './query-robots';

describe('filtre URL robots', () => {
  it('parametresiz veya boş parametre indekslenir', () => {
    expect(hasFilterQuery(undefined)).toBe(false);
    expect(hasFilterQuery({})).toBe(false);
    expect(hasFilterQuery({ q: '  ', kategori: undefined })).toBe(false);
  });
  it('herhangi bir dolu filtre / sayfa parametresi noindex, follow yapar', () => {
    expect(hasFilterQuery({ kategori: 'yok' })).toBe(true);
    expect(hasFilterQuery({ sayfa: ['2'] })).toBe(true);
    const m = withFilterRobots({ title: 'x', robots: { index: true, follow: true } }, { sehir: 'izmir' });
    expect(m.robots).toEqual({ index: false, follow: true });
    expect(m.title).toBe('x');
  });
});
