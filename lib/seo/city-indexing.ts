import { isDatabaseConfigured, prisma } from '@/lib/db/prisma';

/**
 * İl sayfası indeksleme politikası (GÖREV 06.2).
 * 81 il seçilebilir; ancak yaklaşan yayında etkinliği olmayan il sayfası
 * "ince içerik"tir → noindex,follow ve sitemap dışı. Veritabanına
 * erişilemezse (build, kesinti) önceki davranış korunur: indekslenebilir.
 */
export async function getUpcomingCountsByCitySlug(now = new Date()): Promise<Map<string, number> | null> {
  if (!isDatabaseConfigured()) return null;
  try {
    const rows = await prisma.$queryRaw<Array<{ slug: string; n: bigint }>>`
      SELECT c.slug, COUNT(e.id)::bigint AS n
      FROM cities c
      JOIN events e ON e.city_id = c.id
      WHERE e.status = 'published' AND e.deleted_at IS NULL AND e.start_date >= ${now}
      GROUP BY c.slug`;
    return new Map(rows.map((r) => [r.slug, Number(r.n)]));
  } catch {
    return null;
  }
}

export async function shouldIndexCityPage(citySlug: string): Promise<boolean> {
  const counts = await getUpcomingCountsByCitySlug();
  if (!counts) return true;
  return (counts.get(citySlug) ?? 0) > 0;
}
