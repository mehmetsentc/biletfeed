import { describe, expect, it } from 'vitest';
import { appendUniqueById, paginateChronological } from './pagination';

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}` }));

/** Tüm sayfaları imleçle gezer (DB'nin `cursor + skip 1` davranışı). */
function walk(all: { id: string }[], limit: number, reorder?: (p: { id: string }[]) => { id: string }[]) {
  const shown: string[] = [];
  let cursor: string | null = null;
  for (let guard = 0; guard < 50; guard++) {
    const start = cursor ? all.findIndex((r) => r.id === cursor) + 1 : 0;
    const window = all.slice(start, start + limit + 1);
    const res = paginateChronological(window, limit, reorder);
    shown.push(...res.posts.map((p) => p.id));
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return shown;
}

describe('paginateChronological', () => {
  it('yeniden sıralama olsa da her haber tam bir kez görünür', () => {
    const all = rows(40);
    // okunmamış önce: tek sayılı id'ler "görülmüş" → sona
    const reorder = (p: { id: string }[]) => [
      ...p.filter((x) => Number(x.id.slice(1)) % 2 === 0),
      ...p.filter((x) => Number(x.id.slice(1)) % 2 === 1)
    ];
    const shown = walk(all, 12, reorder);
    expect(shown).toHaveLength(40);
    expect(new Set(shown).size).toBe(40);
  });

  it('imleç kronolojik son öğedir, yeniden sıralanmış dilimin sonu değil', () => {
    const res = paginateChronological(rows(13), 12, (p) => [...p].reverse());
    expect(res.nextCursor).toBe('p11');
    expect(res.posts[0]?.id).toBe('p11');
  });

  it('son sayfada imleç yok', () => {
    expect(paginateChronological(rows(5), 12).nextCursor).toBeNull();
  });

  it('yeniden sıralama öğe çoğaltamaz veya ekleyemez', () => {
    const res = paginateChronological(rows(3), 12, (p) => [...p, p[0]!, { id: 'x' }]);
    expect(res.posts.map((p) => p.id)).toEqual(['p0', 'p1', 'p2']);
  });
});

describe('appendUniqueById', () => {
  it('tekrarlayan haberleri eklemez', () => {
    expect(appendUniqueById([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }, { id: 'c' }]).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });
});
