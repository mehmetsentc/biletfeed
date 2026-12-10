import { describe, expect, it } from 'vitest';
import { getPageItems } from './pagination';

describe('getPageItems', () => {
  it('az sayfada hepsini gösterir', () => {
    expect(getPageItems(2, 5)).toEqual([1, 2, 3, 4, 5]);
  });
  it('ortada iki yanda boşluk', () => {
    expect(getPageItems(7, 20)).toEqual([1, 'ellipsis', 6, 7, 8, 'ellipsis', 20]);
  });
  it('başta ve sonda tek sayfalık boşluğu sayıyla doldurur', () => {
    expect(getPageItems(1, 10)).toEqual([1, 2, 'ellipsis', 10]);
    expect(getPageItems(3, 10)).toEqual([1, 2, 3, 4, 'ellipsis', 10]);
    expect(getPageItems(10, 10)).toEqual([1, 'ellipsis', 9, 10]);
  });
  it('geçersiz girdileri sınırlar', () => {
    expect(getPageItems(99, 3)).toEqual([1, 2, 3]);
    expect(getPageItems(1, 0)).toEqual([]);
  });
});
