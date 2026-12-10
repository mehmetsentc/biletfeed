import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db/prisma', () => ({ prisma: {}, ensureDbConnection: async () => {} }));

import {
  ATTENDEE_SORTS,
  ATTENDEE_STATUS_FILTERS,
  attendeeOrderBy,
  buildAttendeeWhere,
  formatOrderRef,
  parseAttendeeQuery
} from './organizer-attendees';

describe('parseAttendeeQuery', () => {
  it('geçersiz değerleri varsayılana düşürür', () => {
    expect(parseAttendeeQuery({ durum: 'x', sirala: 'drop table', sayfa: '-3', q: '  a\u0000b  ' })).toEqual({
      status: 'all',
      sort: 'created_desc',
      page: 1,
      q: 'ab'
    });
  });
  it('geçerli değerleri korur, aramayı 80 karakterle sınırlar', () => {
    const q = parseAttendeeQuery({ durum: 'refunded', sirala: 'name_asc', sayfa: '4', q: 'x'.repeat(200) });
    expect(q.status).toBe('refunded');
    expect(q.sort).toBe('name_asc');
    expect(q.page).toBe(4);
    expect(q.q).toHaveLength(80);
  });
});

describe('buildAttendeeWhere — organizatör izolasyonu', () => {
  it('organizerId olmadan sorgu kurulmaz', () => {
    expect(() =>
      buildAttendeeWhere({ organizerId: '', query: { status: 'all', q: '' } })
    ).toThrow();
  });

  it('her filtre/arama kombinasyonunda kapsam en dışta kalır', () => {
    const filters = [
      'all',
      'ticket',
      'loca',
      { kind: 'all' as const },
      { kind: 'invitation' as const },
      { kind: 'ticketTypes' as const, ticketTypeIds: ['t1'] }
    ] as const;
    for (const status of ATTENDEE_STATUS_FILTERS) {
      for (const filter of filters) {
        const where = buildAttendeeWhere({
          organizerId: 'org-A',
          eventId: 'ev-1',
          filter: filter as never,
          query: { status, q: 'ali' }
        });
        expect(where.event).toEqual({ organizerId: 'org-A', id: 'ev-1' });
        expect(where.deletedAt).toBeNull();
        // OR yalnızca AND içinde — üst düzeyde kapsamı aşan OR yok
        expect((where as Record<string, unknown>).OR).toBeUndefined();
      }
    }
  });

  it('giriş yapmamış = geçerli ve hiç taranmamış', () => {
    const where = buildAttendeeWhere({
      organizerId: 'o',
      query: { status: 'not_entered', q: '' }
    });
    expect(where.AND).toContainEqual({ status: 'VALID', scannedAt: null, entryCount: 0 });
  });
});

describe('attendeeOrderBy / formatOrderRef', () => {
  it('her sıralama deterministik (id ile kırılır)', () => {
    for (const s of ATTENDEE_SORTS) {
      const order = attendeeOrderBy(s);
      expect(order[order.length - 1]).toEqual({ id: 'asc' });
    }
  });
  it('sipariş referansı kısa ve tahmin edilebilir biçimde', () => {
    expect(formatOrderRef('3f2a9c1e-1111-2222-3333-444455556666')).toBe('#3F2A9C1E');
  });
});

import { csvSafeText } from '@/lib/export/csv';

describe('csvSafeText', () => {
  it('formül başlangıçlarını etkisizleştirir', () => {
    expect(csvSafeText('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`);
    expect(csvSafeText('@SUM(A1)')).toBe(`'@SUM(A1)`);
    expect(csvSafeText('+905551112233')).toBe(`'+905551112233`);
    expect(csvSafeText('Ayşe Yılmaz')).toBe('Ayşe Yılmaz');
  });
});
