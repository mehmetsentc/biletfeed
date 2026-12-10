import { describe, expect, it } from 'vitest';
import {
  countTicketsByTab,
  daysUntilLabel,
  filterTicketsByTab,
  groupTicketsByEvent,
  nextUpcomingTicket,
  ticketDisplayStatus,
  type TicketLike
} from './ticket-tabs';

const now = new Date('2026-12-10T12:00:00+03:00').getTime();
type T = TicketLike & { eventSlug: string };
const t = (id: string, date: string, status: TicketLike['status'] = 'VALID', extra: Partial<T> = {}): T => ({
  id, code: `BF-${id}`, eventTitle: `Etkinlik ${id}`, eventSlug: id, eventDate: date, venue: 'Sahne', city: 'İzmir', status, ...extra
});

const tickets = [
  t('far', '2026-12-30T20:00:00+03:00'),
  t('near', '2026-12-11T20:00:00+03:00'),
  t('usedLive', '2026-12-10T10:00:00+03:00', 'USED', { eventEndDate: '2026-12-10T23:00:00+03:00' }),
  t('old', '2026-11-01T20:00:00+03:00', 'USED'),
  t('refunded', '2026-12-20T20:00:00+03:00', 'REFUNDED'),
  t('moving', '2026-12-09T20:00:00+03:00', 'VALID', { eventEndDate: '2026-12-31T20:00:00+03:00' })
];
const pending = new Set(['moving', 'refunded']);

describe('ticket tabs', () => {
  it('yaklaşan en yakın önce; iade edilen yok; devri bekleyen hâlâ göndericide', () => {
    expect(filterTicketsByTab(tickets, 'active', '', pending, now).map((x) => x.id)).toEqual([
      'moving', 'usedLive', 'near', 'far'
    ]);
  });

  it('bir bilet yaklaşan ve geçmişte aynı anda görünmez', () => {
    expect(filterTicketsByTab(tickets, 'past', '', pending, now).map((x) => x.id)).toEqual(['old']);
  });

  it('aktarım bekleyen yalnız açık biletler; iade edilen bilet aktarım bekleyen sayılmaz', () => {
    expect(filterTicketsByTab(tickets, 'transfers', '', pending, now).map((x) => x.id)).toEqual(['moving']);
    expect(countTicketsByTab(tickets, pending, now)).toEqual({ active: 4, past: 1, transfers: 1, refunds: 1 });
  });

  it('arama Türkçe büyük/küçük harfle çalışır', () => {
    expect(filterTicketsByTab(tickets, 'active', 'İZMİR', pending, now)).toHaveLength(4);
    expect(filterTicketsByTab(tickets, 'active', 'bf-near', pending, now).map((x) => x.id)).toEqual(['near']);
  });

  it('sıradaki etkinlik: kullanılmamış, devri beklemeyen en yakın bilet', () => {
    expect(nextUpcomingTicket(tickets, pending, now)?.id).toBe('near');
    expect(nextUpcomingTicket([], pending, now)).toBeNull();
  });

  it('durum: kullanılmış ve iade edilen bilet geçerli gösterilmez', () => {
    expect(ticketDisplayStatus(tickets[1], now)).toEqual({ label: 'Geçerli', tone: 'ok' });
    expect(ticketDisplayStatus(tickets[2], now).label).toBe('Kullanıldı');
    expect(ticketDisplayStatus(tickets[4], now).label).toBe('İade edildi');
    expect(ticketDisplayStatus(t('x', '2026-12-01T20:00:00+03:00'), now).label).toBe('Etkinlik sona erdi');
  });

  it('aynı etkinlik ve saatteki biletler gruplanır, her bilet ayrı kalır', () => {
    const a = t('a', '2026-12-20T20:00:00+03:00', 'VALID', { eventSlug: 'konser' });
    const b = t('b', '2026-12-20T20:00:00+03:00', 'USED', { eventSlug: 'konser' });
    const c = t('c', '2026-12-21T20:00:00+03:00', 'VALID', { eventSlug: 'konser' });
    const groups = groupTicketsByEvent([a, b, c]);
    expect(groups.map((g) => g.tickets.map((x) => x.id))).toEqual([['a', 'b'], ['c']]);
  });

  it('gün etiketi İstanbul takvim gününe göre', () => {
    expect(daysUntilLabel('2026-12-10T23:30:00+03:00', now)).toBe('Bugün');
    expect(daysUntilLabel('2026-12-11T00:30:00+03:00', now)).toBe('Yarın');
    expect(daysUntilLabel('2026-12-13T20:00:00+03:00', now)).toBe('3 gün sonra');
  });
});
