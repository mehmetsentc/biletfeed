import { describe, expect, it } from 'vitest';
import {
  countOrganizerEventFilters,
  matchesOrganizerEventFilter,
  parseOrganizerEventFilter
} from './event-filters';

const now = new Date('2026-12-10T12:00:00Z');
const future = '2026-12-30T20:00:00Z';
const past = '2026-12-01T20:00:00Z';
const ev = (status: any, endDate: string, sold = 0, cap = 100) => ({ status, endDate, ticketSold: sold, ticketCapacity: cap });

describe('organizatör etkinlik filtreleri', () => {
  it('bilinmeyen değer tumu', () => {
    expect(parseOrganizerEventFilter('xyz')).toBe('tumu');
    expect(parseOrganizerEventFilter('iptal')).toBe('iptal');
  });
  it('yayında yalnız bitmemiş yayınlanmış', () => {
    expect(matchesOrganizerEventFilter(ev('published', future), 'yayinda', now)).toBe(true);
    expect(matchesOrganizerEventFilter(ev('published', past), 'yayinda', now)).toBe(false);
  });
  it('tükendi: kapasite dolu ve kapasite tanımlı', () => {
    expect(matchesOrganizerEventFilter(ev('published', future, 100, 100), 'tukendi', now)).toBe(true);
    expect(matchesOrganizerEventFilter(ev('published', future, 0, 0), 'tukendi', now)).toBe(false);
  });
  it('geçmiş taslak ve iptali içermez', () => {
    expect(matchesOrganizerEventFilter(ev('published', past), 'gecmis', now)).toBe(true);
    expect(matchesOrganizerEventFilter(ev('draft', past), 'gecmis', now)).toBe(false);
    expect(matchesOrganizerEventFilter(ev('cancelled', past), 'gecmis', now)).toBe(false);
  });
  it('sayımlar', () => {
    const c = countOrganizerEventFilters(
      [ev('published', future), ev('draft', future), ev('cancelled', past), ev('pending', future)],
      now
    );
    expect(c).toMatchObject({ tumu: 4, yayinda: 1, taslak: 1, iptal: 1, onay: 1, gecmis: 0 });
  });
});
