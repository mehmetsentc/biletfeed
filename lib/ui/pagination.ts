/**
 * Sayfalama için gösterilecek sayfa numaraları. Uzun listelerde ilk/son
 * sayfa ve etkin sayfanın komşuları gösterilir, aralar 'ellipsis' olur.
 * Örn. (7, 20) → [1, 'ellipsis', 6, 7, 8, 'ellipsis', 20]
 */
export type PageItem = number | 'ellipsis';

export function getPageItems(current: number, total: number, siblings = 1): PageItem[] {
  if (total <= 0) return [];
  const page = Math.min(Math.max(1, Math.trunc(current) || 1), total);
  const windowSize = siblings * 2 + 5; // ilk + son + etkin + komşular + 2 boşluk
  if (total <= windowSize) return Array.from({ length: total }, (_, i) => i + 1);

  const start = Math.max(2, page - siblings);
  const end = Math.min(total - 1, page + siblings);
  const items: PageItem[] = [1];
  if (start > 2) items.push(start === 3 ? 2 : 'ellipsis');
  for (let p = start; p <= end; p++) items.push(p);
  if (end < total - 1) items.push(end === total - 2 ? total - 1 : 'ellipsis');
  items.push(total);
  return items;
}
