/**
 * Biletlerim sekmeleri — saf fonksiyonlar (yalnız görüntüleme; bilet durumu
 * veya QR doğrulaması burada değişmez).
 *
 * - Yaklaşan: iptal/iade olmayan, etkinliği bitmemiş; en yakın önce.
 * - Geçmiş: iptal/iade olmayan, etkinliği bitmiş; en yeni önce.
 * - Aktarım bekleyen: kullanıcının başlattığı, henüz kabul edilmemiş devirler.
 *   Kabul edilene kadar bilet göndericinindir; "Yaklaşan"da da kalır.
 * - İptal / iade: CANCELLED veya REFUNDED; giriş bileti olarak sunulmaz.
 * Bir bilet "Yaklaşan" ve "Geçmiş" sekmelerinde aynı anda görünmez.
 */
export type TicketTab = 'active' | 'past' | 'transfers' | 'refunds';

export type TicketLike = {
  id: string;
  code: string;
  eventTitle: string;
  eventDate: string;
  eventEndDate?: string;
  venue: string;
  city: string;
  status: 'VALID' | 'USED' | 'CANCELLED' | 'REFUNDED';
  isInvitation?: boolean;
};

const endMs = (t: TicketLike) => new Date(t.eventEndDate ?? t.eventDate).getTime();
const startMs = (t: TicketLike) => new Date(t.eventDate).getTime();
const isClosed = (t: TicketLike) => t.status === 'CANCELLED' || t.status === 'REFUNDED';

export function ticketTabOf(t: TicketLike, pendingOutgoing: Set<string>, now: number): TicketTab[] {
  const tabs: TicketTab[] = [];
  if (isClosed(t)) tabs.push('refunds');
  else tabs.push(endMs(t) >= now ? 'active' : 'past');
  if (pendingOutgoing.has(t.id) && !isClosed(t)) tabs.push('transfers');
  return tabs;
}

/** Bilet kartında gösterilecek durum; kullanılmış bilet "kullanılabilir" sunulmaz. */
export function ticketDisplayStatus(
  t: TicketLike,
  now: number = Date.now()
): { label: string; tone: 'ok' | 'neutral' | 'warn' | 'error' } {
  if (t.status === 'REFUNDED') return { label: 'İade edildi', tone: 'neutral' };
  if (t.status === 'CANCELLED') return { label: 'İptal edildi', tone: 'error' };
  if (t.status === 'USED') return { label: 'Kullanıldı', tone: 'neutral' };
  if (endMs(t) < now) return { label: 'Etkinlik sona erdi', tone: 'neutral' };
  return { label: 'Geçerli', tone: 'ok' };
}

export type TicketGroup<T extends TicketLike> = { key: string; tickets: T[] };

/** Aynı etkinlik + aynı başlangıç saatindeki biletleri gruplar; sıra korunur. */
export function groupTicketsByEvent<T extends TicketLike & { eventSlug: string }>(tickets: T[]): TicketGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const t of tickets) {
    const key = `${t.eventSlug}|${t.eventDate}`;
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }
  return [...groups.entries()].map(([key, list]) => ({ key, tickets: list }));
}

export function filterTicketsByTab<T extends TicketLike>(
  tickets: T[],
  tab: TicketTab,
  search: string,
  transferred: Set<string>,
  now: number = Date.now()
): T[] {
  const q = search.trim().toLocaleLowerCase('tr');
  const rows = tickets.filter((t) => ticketTabOf(t, transferred, now).includes(tab));
  const matched = q
    ? rows.filter((t) =>
        [t.eventTitle, t.code, t.venue, t.city].some((v) => v.toLocaleLowerCase('tr').includes(q))
      )
    : rows;
  return [...matched].sort((a, b) =>
    tab === 'active' ? startMs(a) - startMs(b) : startMs(b) - startMs(a)
  );
}

export function countTicketsByTab(
  tickets: TicketLike[],
  transferred: Set<string>,
  now: number = Date.now()
): Record<TicketTab, number> {
  const counts: Record<TicketTab, number> = { active: 0, past: 0, transfers: 0, refunds: 0 };
  for (const t of tickets) for (const tab of ticketTabOf(t, transferred, now)) counts[tab] += 1;
  return counts;
}

/** Sıradaki etkinlik: yaklaşan, geçerli (kullanılmamış, devri beklemeyen) bilet; en yakın başlangıç. */
export function nextUpcomingTicket<T extends TicketLike>(
  tickets: T[],
  transferred: Set<string>,
  now: number = Date.now()
): T | null {
  return (
    filterTicketsByTab(tickets, 'active', '', transferred, now).find((t) => t.status === 'VALID' && !transferred.has(t.id)) ?? null
  );
}

/** "Bugün", "Yarın", "3 gün sonra" — İstanbul saatine göre takvim günü farkı. */
export function daysUntilLabel(eventDate: string, now: number = Date.now()): string {
  const day = (ms: number) =>
    new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
  const diff = Math.round(
    (new Date(day(new Date(eventDate).getTime())).getTime() - new Date(day(now)).getTime()) / 86_400_000
  );
  if (diff <= 0) return 'Bugün';
  if (diff === 1) return 'Yarın';
  return `${diff} gün sonra`;
}
