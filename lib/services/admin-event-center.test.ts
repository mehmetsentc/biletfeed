import { describe, expect, it } from 'vitest';
import { buildEventCenterWhere, hasEventCenterFilter, parseEventCenterFilters } from './admin-event-center';

const now = new Date('2026-12-10T12:00:00Z');

describe('etkinlik merkezi filtreleri', () => {
  it('beyaz liste dışı ve biçimsiz değerleri atar', () => {
    const f = parseEventCenterFilters({
      durum: 'hacked',
      kaynak: 'external',
      sehir: 'İstanbul; drop',
      organizator: 'not-a-uuid',
      baslangic: '2026-13',
      sayfa: '2'
    });
    expect(f.durum).toBeUndefined();
    expect(f.kaynak).toBe('external');
    expect(f.sehir).toBeUndefined();
    expect(f.organizator).toBeUndefined();
    expect(f.baslangic).toBeUndefined();
    expect(f.page).toBe(2);
  });

  it('filtre yokken yalnız silinmemiş etkinlikler', () => {
    const f = parseEventCenterFilters({});
    expect(hasEventCenterFilter(f)).toBe(false);
    expect(buildEventCenterWhere(f, now)).toEqual({ AND: [{ deletedAt: null }] });
  });

  it('satışta: iç kaynak, yayında, başlamamış, aktif bilet türü', () => {
    const w = buildEventCenterWhere(parseEventCenterFilters({ satis: 'acik' }), now);
    expect(w.AND).toContainEqual({
      listingType: 'internal',
      status: 'published',
      startDate: { gte: now },
      ticketTypes: { some: { status: 'active' } }
    });
  });

  it('tarih aralığı İstanbul gününe göre', () => {
    const w = buildEventCenterWhere(parseEventCenterFilters({ baslangic: '2026-12-01', bitis: '2026-12-31' }), now);
    expect(w.AND).toContainEqual({ startDate: { gte: new Date('2026-11-30T21:00:00.000Z') } });
    expect(w.AND).toContainEqual({ startDate: { lte: new Date('2026-12-31T20:59:59.999Z') } });
  });
});
