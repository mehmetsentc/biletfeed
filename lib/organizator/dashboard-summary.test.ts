import { describe, expect, it } from 'vitest';
import { buildDashboardSummary, type DashboardEventInput } from './dashboard-summary';

const now = new Date('2026-12-10T12:00:00Z');
const mk = (p: Partial<DashboardEventInput>): DashboardEventInput => ({
  id: p.id ?? 'e',
  title: p.title ?? 'E',
  status: p.status ?? 'published',
  startDate: p.startDate ?? new Date('2026-12-20T18:00:00Z'),
  endDate: p.endDate ?? new Date('2026-12-20T22:00:00Z'),
  ticketSold: p.ticketSold ?? 0,
  ticketCapacity: p.ticketCapacity ?? 100
});

describe('buildDashboardSummary', () => {
  it('boş liste: sıfırlar, doluluk null', () => {
    const s = buildDashboardSummary([], now);
    expect(s).toMatchObject({ activeEvents: 0, upcomingEvents: 0, capacityFill: null, attention: [] });
  });
  it('yalnız yayındaki bitmemiş etkinlikler doluluğa girer', () => {
    const s = buildDashboardSummary(
      [
        mk({ id: 'a', ticketSold: 25, ticketCapacity: 100 }),
        mk({ id: 'b', status: 'draft', ticketSold: 0, ticketCapacity: 500 }),
        mk({ id: 'c', endDate: new Date('2026-12-01T00:00:00Z'), ticketSold: 90, ticketCapacity: 100 })
      ],
      now
    );
    expect(s.capacityFill).toEqual({ sold: 25, capacity: 100, pct: 25 });
    expect(s.activeEvents).toBe(1);
    expect(s.draftEvents).toBe(1);
  });
  it('yaklaşanlar tarihe göre sıralı ve sınırlı', () => {
    const s = buildDashboardSummary(
      [
        mk({ id: 'late', startDate: new Date('2026-12-30T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') }),
        mk({ id: 'soon', startDate: new Date('2026-12-11T00:00:00Z') })
      ],
      now,
      1
    );
    expect(s.nextEvents.map((e) => e.id)).toEqual(['soon']);
    expect(s.upcomingEvents).toBe(2);
  });
  it('kapasitesiz yayındaki etkinlik dikkat listesine girer', () => {
    const s = buildDashboardSummary([mk({ id: 'z', ticketCapacity: 0 }), mk({ id: 'p', status: 'pending' })], now);
    expect(s.attention.map((a) => a.id)).toEqual(['no-tickets-z', 'pending']);
  });
});
