import { describe, expect, it } from 'vitest';
import { getTicketTypeState } from './ticket-type-state';

const now = new Date('2026-12-10T12:00:00Z');
const base = { status: 'active', sold: 10, capacity: 100, saleStartDate: '2026-12-01T00:00:00Z', saleEndDate: '2026-12-29T00:00:00Z' };

describe('getTicketTypeState', () => {
  it('satışta, kalan ve yüzde', () => {
    expect(getTicketTypeState(base, { eventInactive: false, now })).toMatchObject({ key: 'on_sale', remaining: 90, pct: 10 });
  });
  it('etkinlik pasifse inaktif', () => {
    expect(getTicketTypeState(base, { eventInactive: true, now }).key).toBe('inactive');
  });
  it('elle tükendi işareti veya kapasite dolu', () => {
    expect(getTicketTypeState(base, { eventInactive: false, soldOutFlag: true, now }).key).toBe('sold_out');
    expect(getTicketTypeState({ ...base, sold: 100 }, { eventInactive: false, now }).key).toBe('sold_out');
  });
  it('satış penceresi', () => {
    expect(getTicketTypeState({ ...base, saleStartDate: '2026-12-20T00:00:00Z' }, { eventInactive: false, now }).key).toBe('not_started');
    expect(getTicketTypeState({ ...base, saleEndDate: '2026-12-05T00:00:00Z' }, { eventInactive: false, now }).key).toBe('ended');
  });
  it('fazla satışta kalan negatif olmaz', () => {
    expect(getTicketTypeState({ ...base, sold: 120 }, { eventInactive: false, now }).remaining).toBe(0);
  });
});
