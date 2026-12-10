/**
 * Feed sayfalama: imleç her zaman KRONOLOJİK sıradaki son öğedir.
 *
 * Kişiselleştirme (okunmamış önce) ve şehir önceliği yalnız sayfanın kendi
 * içinde sıralamayı değiştirir. Aksi hâlde yeniden sıralanmış dilimin son
 * öğesi imleç olunca sonraki sayfa kronolojide atlar: bazı haberler hiç
 * görünmez, bazıları iki kez görünür.
 */
export function paginateChronological<T extends { id: string }>(
  rowsChronological: T[],
  limit: number,
  reorderWithinPage: (page: T[]) => T[] = (p) => p
): { posts: T[]; nextCursor: string | null } {
  const hasMore = rowsChronological.length > limit;
  const page = hasMore ? rowsChronological.slice(0, limit) : rowsChronological;
  const nextCursor = hasMore ? page[page.length - 1]?.id ?? null : null;
  const reordered = reorderWithinPage([...page]);
  // Savunma: yeniden sıralama öğe ekleyemez/çoğaltamaz.
  const ids = new Set(page.map((p) => p.id));
  const seen = new Set<string>();
  const posts = reordered.filter((p) => ids.has(p.id) && !seen.has(p.id) && seen.add(p.id));
  return { posts, nextCursor };
}

/** Sayfalar birleştirilirken aynı haber iki kez eklenmez. */
export function appendUniqueById<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const ids = new Set(existing.map((p) => p.id));
  return [...existing, ...incoming.filter((p) => !ids.has(p.id) && ids.add(p.id))];
}
