import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db/prisma', () => ({ prisma: {}, ensureDbConnection: vi.fn() }));

import { orderHistoryStatus, toOrderHistoryRow } from './order-history';

const now = new Date('2026-12-10T12:00:00Z');
const base = {
  id: 'a1b2c3d4-0000-0000-0000-000000000000',
  status: 'paid' as const,
  total: 250,
  discount: 0,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  paidAt: new Date('2026-12-01T10:01:00Z'),
  expiresAt: null,
  items: [{ quantity: 2, unitPrice: 125, ticketType: { name: 'Genel' } }],
  purchasedTickets: [{ id: 't1' }, { id: 't2' }],
  event: { title: 'Konser', slug: 'konser', coverImage: null, startDate: new Date('2026-12-20T18:00:00Z'), city: { name: 'İstanbul' } }
};

describe('order history', () => {
  it('süresi geçmiş bekleyen sipariş "expired" olur, diğer durumlar korunur', () => {
    expect(orderHistoryStatus({ status: 'pending', expiresAt: new Date('2026-12-10T11:00:00Z') }, now)).toBe('expired');
    expect(orderHistoryStatus({ status: 'pending', expiresAt: new Date('2026-12-10T13:00:00Z') }, now)).toBe('pending');
    expect(orderHistoryStatus({ status: 'refunded', expiresAt: null }, now)).toBe('refunded');
  });

  it('DTO ödeme referansı ve kişisel veri taşımaz', () => {
    const raw = {
      ...base,
      paymentId: 'pay_secret',
      paymentSessionId: 'sess',
      attendeeTcKimlik: '12345678901',
      attendeePhone: '5550000000',
      commission: 12
    };
    const row = toOrderHistoryRow(raw, now);
    const json = JSON.stringify(row);
    for (const leak of ['pay_secret', 'sess', '12345678901', '5550000000', 'commission']) {
      expect(json).not.toContain(leak);
    }
    expect(row.shortId).toBe('A1B2C3D4');
    expect(row.ticketCount).toBe(2);
    expect(row.items[0]).toEqual({ name: 'Genel', quantity: 2, unitPrice: 125 });
    expect(row.event.city).toBe('İstanbul');
  });
});
