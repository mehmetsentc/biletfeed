import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db/prisma', () => ({ prisma: {}, ensureDbConnection: async () => {} }));

import { buildFinanceOrderWhere, parseFinanceQuery } from './organizer-finance-summary';

const EV = '3f2a9c1e-1111-2222-3333-444455556666';

describe('parseFinanceQuery', () => {
  it('geçersiz etkinlik ve tarihleri yok sayar', () => {
    const q = parseFinanceQuery({ etkinlik: "x' OR 1=1", baslangic: '2026-13-99', bitis: 'dün' });
    expect(q.eventId).toBeUndefined();
    expect(q.range).toEqual({ from: undefined, to: undefined });
  });
  it('İstanbul gün sınırlarını kullanır ve ters aralığı düzeltir', () => {
    const q = parseFinanceQuery({ etkinlik: EV, baslangic: '2026-12-10', bitis: '2026-12-01' });
    expect(q.eventId).toBe(EV);
    expect(q.fromStr).toBe('2026-12-01');
    expect(q.toStr).toBe('2026-12-10');
    expect(q.range.from?.toISOString()).toBe('2026-11-30T21:00:00.000Z');
    expect(q.range.to?.toISOString()).toBe('2026-12-10T20:59:59.999Z');
  });
});

describe('buildFinanceOrderWhere', () => {
  it('her zaman organizatöre ve satış sağlayıcılarına sınırlıdır', () => {
    const where = buildFinanceOrderWhere('org-A', { eventId: EV, range: {} });
    expect(where.organizerId).toBe('org-A');
    expect(where.deletedAt).toBeNull();
    expect(where.paymentProvider).toEqual({ notIn: ['invitation', 'print'] });
    expect(where.eventId).toBe(EV);
    expect(where.createdAt).toBeUndefined();
  });
  it('organizerId olmadan kurulmaz', () => {
    expect(() => buildFinanceOrderWhere('', { range: {} })).toThrow();
  });
});
