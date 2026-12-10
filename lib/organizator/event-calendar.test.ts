import { describe, expect, it } from 'vitest';
import {
  buildMonthGrid,
  formatMonthParam,
  groupEventsByDay,
  istanbulDayKey,
  parseEventView,
  parseMonthParam,
  shiftMonth
} from './event-calendar';

describe('event-calendar', () => {
  it('ay parametresi doğrulanır, geçersizse bugünün ayı', () => {
    expect(parseMonthParam('2026-12')).toEqual({ year: 2026, month: 12 });
    expect(parseMonthParam('2026-13', new Date('2026-03-05T10:00:00Z'))).toEqual({ year: 2026, month: 3 });
    expect(formatMonthParam(shiftMonth({ year: 2026, month: 12 }, 1))).toBe('2027-01');
    expect(formatMonthParam(shiftMonth({ year: 2026, month: 1 }, -1))).toBe('2025-12');
  });

  it('Aralık 2026 ızgarası Pazartesi başlar ve tam haftalardan oluşur', () => {
    const grid = buildMonthGrid({ year: 2026, month: 12 });
    expect(grid.length % 7).toBe(0);
    // 1 Aralık 2026 Salı → önünde 1 gün (30 Kasım)
    expect(grid[0]).toEqual({ key: '2026-11-30', day: 30, inMonth: false });
    expect(grid[1]).toEqual({ key: '2026-12-01', day: 1, inMonth: true });
    expect(grid.filter((c) => c.inMonth)).toHaveLength(31);
  });

  it('İstanbul gün sınırı: UTC 21:30 ertesi güne düşer', () => {
    expect(istanbulDayKey(new Date('2026-12-09T21:30:00Z'))).toBe('2026-12-10');
  });

  it('çok günlü etkinlik her güne yayılır, görünmeyen günler atlanır', () => {
    const keys = new Set(buildMonthGrid({ year: 2026, month: 12 }).map((c) => c.key));
    const map = groupEventsByDay(
      [
        { id: 'fest', startDate: '2026-12-30T17:00:00Z', endDate: '2027-01-02T20:00:00Z' },
        { id: 'tek', startDate: '2026-12-10T17:00:00Z', endDate: '2026-12-10T20:00:00Z' },
        { id: 'bozuk', startDate: 'x', endDate: 'y' }
      ],
      keys
    );
    expect(map.get('2026-12-10')?.map((e) => e.id)).toEqual(['tek']);
    expect(map.get('2026-12-30')?.map((e) => e.id)).toEqual(['fest']);
    expect(map.get('2026-12-31')?.map((e) => e.id)).toEqual(['fest']);
    expect(map.has('2027-01-05')).toBe(false);
  });

  it('görünüm parametresi', () => {
    expect(parseEventView('takvim')).toBe('takvim');
    expect(parseEventView('<script>')).toBe('liste');
  });
});
