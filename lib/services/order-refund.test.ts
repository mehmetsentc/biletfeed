import { beforeEach, describe, expect, it, vi } from 'vitest';

type Ticket = { id: string; status: string; ticketTypeId: string; seatUnitId: null; deletedAt: Date | null };

const st = vi.hoisted(() => ({
  tickets: [] as Ticket[],
  bankCount: 0,
  refund: vi.fn(),
  audit: vi.fn(),
  bankCreate: vi.fn()
}));

function matchTicket(t: Ticket, where: Record<string, unknown>): boolean {
  if (where.id && !((where.id as { in: string[] }).in.includes(t.id))) return false;
  if (typeof where.status === 'string' && t.status !== where.status) return false;
  if (where.status && typeof where.status === 'object') {
    const s = where.status as { in?: string[] };
    if (s.in && !s.in.includes(t.status)) return false;
  }
  if (where.deletedAt === null && t.deletedAt !== null) return false;
  if (where.OR) {
    return (where.OR as Array<Record<string, unknown>>).some((c) =>
      'deletedAt' in c ? t.deletedAt !== null : !['VALID', 'USED'].includes(t.status)
    );
  }
  return true;
}

const db = vi.hoisted(() => {
  const d: Record<string, unknown> = {};
  return d;
});

vi.mock('@/lib/db/prisma', () => {
  Object.assign(db, {
    order: {
      findFirst: vi.fn(async () => ({
        id: 'order-1',
        status: 'paid',
        total: 100,
        paymentProvider: 'iyzico',
        paymentId: 'iyzico:12345',
        purchasedTickets: st.tickets.filter((t) => t.deletedAt === null),
        items: [],
        user: { displayName: 'X' }
      })),
      update: vi.fn()
    },
    purchasedTicket: {
      count: vi.fn(async ({ where }: { where: Record<string, unknown> }) => st.tickets.filter((t) => matchTicket(t, where)).length),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: { status: string } }) => {
        const hit = st.tickets.filter((t) => matchTicket(t, where));
        hit.forEach((t) => (t.status = data.status));
        return { count: hit.length };
      })
    },
    bankRefundRequest: { count: vi.fn(async () => st.bankCount), create: st.bankCreate },
    ticketType: { update: vi.fn() },
    transaction: { updateMany: vi.fn() },
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db))
  });
  return { prisma: db, ensureDbConnection: vi.fn(async () => undefined) };
});
vi.mock('next/server', () => ({ after: vi.fn() }));
vi.mock('@/lib/payments/provider', () => ({
  getPaymentProvider: () => ({ refundPayment: st.refund })
}));
vi.mock('@/lib/accounting/audit', () => ({ logAccountingAudit: st.audit }));

import { processOrderRefund } from '@/lib/services/order-refund';

function ticket(id: string, status = 'VALID', deletedAt: Date | null = null): Ticket {
  return { id, status, ticketTypeId: 'tt-1', seatUnitId: null, deletedAt };
}

beforeEach(() => {
  st.tickets = [ticket('t1'), ticket('t2')];
  st.bankCount = 0;
  st.refund.mockReset();
  st.audit.mockReset().mockResolvedValue(undefined);
  st.bankCreate.mockReset().mockResolvedValue({ id: 'bank-1' });
});

describe('processOrderRefund — iyzico V1 hotfix korumaları', () => {
  it('temiz sipariş: tam iade PSP ile yapılır, tutar sipariş tutarını aşmaz', async () => {
    st.refund.mockResolvedValue({ ok: true, providerRefundId: 'iyzico-refund-tx:999' });
    const r = await processOrderRefund({ orderId: 'order-1' });
    expect(r.ok).toBe(true);
    expect(st.refund).toHaveBeenCalledTimes(1);
    expect(st.refund.mock.calls[0]![0]).toMatchObject({ amount: 100, paymentId: 'iyzico:12345' });
    expect(st.tickets.every((t) => t.status === 'REFUNDED')).toBe(true);
  });

  it('ilk kısmi iade oranlı tutarla gider', async () => {
    st.refund.mockResolvedValue({ ok: true, providerRefundId: 'x' });
    await processOrderRefund({ orderId: 'order-1', ticketIds: ['t1'] });
    expect(st.refund.mock.calls[0]![0]).toMatchObject({ amount: 50 });
  });

  it('önceden kısmi iade yapılmış sipariş: ikinci iade PSP\'ye gitmez (tavan aşımı riski)', async () => {
    st.tickets = [ticket('t1', 'REFUNDED'), ticket('t2')];
    const r = await processOrderRefund({ orderId: 'order-1', fallbackBankRefund: true, bankDetails: { accountHolder: 'A B', iban: 'TR000000000000000000000000' } });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/önceki iade/);
    expect(st.refund).not.toHaveBeenCalled();
    expect(st.bankCreate).not.toHaveBeenCalled();
    expect(st.tickets[1]!.status).toBe('VALID');
  });

  it('parasız iptal edilmiş (silinmiş) bilet varsa para iadesi yapılmaz', async () => {
    st.tickets = [ticket('t1', 'CANCELLED', new Date()), ticket('t2')];
    const r = await processOrderRefund({ orderId: 'order-1' });
    expect(r.ok).toBe(false);
    expect(st.refund).not.toHaveBeenCalled();
  });

  it('önceki banka iade talebi varsa para iadesi yapılmaz', async () => {
    st.bankCount = 1;
    const r = await processOrderRefund({ orderId: 'order-1' });
    expect(r.ok).toBe(false);
    expect(st.refund).not.toHaveBeenCalled();
  });

  it('belirsiz sonuç: sahiplenme korunur, banka iadesi açılmaz, audit yazılır', async () => {
    st.refund.mockResolvedValue({ ok: false, uncertain: true, error: 'belirsiz' });
    const r = await processOrderRefund({
      orderId: 'order-1',
      fallbackBankRefund: true,
      bankDetails: { accountHolder: 'A B', iban: 'TR000000000000000000000000' },
      actorId: '11111111-1111-4111-8111-111111111111'
    });
    expect(r.ok).toBe(false);
    expect(st.bankCreate).not.toHaveBeenCalled();
    expect(st.tickets.every((t) => t.status === 'REFUNDED')).toBe(true);
    expect(st.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'refund.uncertain', entityId: 'order-1' }));
  });

  it('aynı iade tekrar gönderilirse (belirsiz sonrası) PSP çağrılmaz', async () => {
    st.refund.mockResolvedValue({ ok: false, uncertain: true, error: 'belirsiz' });
    await processOrderRefund({ orderId: 'order-1' });
    st.refund.mockClear();
    await expect(processOrderRefund({ orderId: 'order-1' })).rejects.toThrow(/geçerli bilet yok/);
    await expect(processOrderRefund({ orderId: 'order-1', ticketIds: ['t1'] })).rejects.toThrow();
    expect(st.refund).not.toHaveBeenCalled();
  });

  it('güvenlik reddi (blockFallback): sahiplenme bırakılır, banka iadesine düşülmez', async () => {
    st.refund.mockResolvedValue({ ok: false, blockFallback: true, error: 'Ödeme kimliği uyuşmuyor' });
    const r = await processOrderRefund({
      orderId: 'order-1',
      fallbackBankRefund: true,
      bankDetails: { accountHolder: 'A B', iban: 'TR000000000000000000000000' }
    });
    expect(r).toMatchObject({ ok: false, message: 'Ödeme kimliği uyuşmuyor' });
    expect(st.bankCreate).not.toHaveBeenCalled();
    expect(st.tickets.every((t) => t.status === 'VALID')).toBe(true);
  });

  it('kesin başarısızlık (ör. çok kalemli): mevcut banka iadesi akışı korunur', async () => {
    st.refund.mockResolvedValue({ ok: false, error: 'Çok kalemli ödeme' });
    const r = await processOrderRefund({
      orderId: 'order-1',
      fallbackBankRefund: true,
      bankDetails: { accountHolder: 'A B', iban: 'TR000000000000000000000000' }
    });
    expect(r.ok).toBe(true);
    expect(st.bankCreate).toHaveBeenCalledTimes(1);
  });

  it('kesin başarısızlık, banka bilgisi yok: sahiplenme bırakılır', async () => {
    st.refund.mockResolvedValue({ ok: false, error: 'red' });
    const r = await processOrderRefund({ orderId: 'order-1' });
    expect(r.ok).toBe(false);
    expect(st.tickets.every((t) => t.status === 'VALID')).toBe(true);
  });
});

describe('processOrderRefund — kilit, niyet kaydı', () => {
  it('PSP çağrısından önce kalıcı niyet kaydı (refund.attempt) yazılır', async () => {
    const order: string[] = [];
    st.audit.mockImplementation(async (a: { action: string }) => { order.push(a.action); });
    st.refund.mockImplementation(async () => { order.push('psp'); return { ok: true, providerRefundId: 'x' }; });
    await processOrderRefund({ orderId: 'order-1' });
    expect(order).toEqual(['refund.attempt', 'psp', 'refund.provider_succeeded']);
  });

  it('niyet kaydı yazılamazsa PSP çağrılmaz ve sahiplenme bırakılır', async () => {
    st.audit.mockRejectedValue(new Error('db'));
    await expect(processOrderRefund({ orderId: 'order-1' })).rejects.toThrow('db');
    expect(st.refund).not.toHaveBeenCalled();
    expect(st.tickets.every((t) => t.status === 'VALID')).toBe(true);
  });

  it('geçmiş kontrolü sipariş kilidi altında yapılır (eşzamanlı ikinci kısmi iade durur)', async () => {
    // İlk istek t1'i sahiplenmiş ve PSP sonucunu bekliyor gibi: t1 REFUNDED
    st.refund.mockResolvedValue({ ok: true, providerRefundId: 'x' });
    st.tickets = [ticket('t1', 'REFUNDED'), ticket('t2')];
    const r = await processOrderRefund({ orderId: 'order-1', ticketIds: ['t2'] });
    expect(r.ok).toBe(false);
    expect(st.refund).not.toHaveBeenCalled();
    const txCalls = (db.$transaction as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    expect(txCalls).toBeGreaterThan(0);
  });
});
