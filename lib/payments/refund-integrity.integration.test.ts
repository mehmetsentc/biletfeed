/**
 * İade bütünlüğü (R4–R8, banka iadesi, EFT güvenliği) — gerçek PostgreSQL, sahte PSP.
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=postgresql://... DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * Gerçek para, gerçek sağlayıcı veya production verisi KULLANILMAZ.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { PaymentProvider, PaymentRefundInput, PaymentRefundResult } from '@/lib/payments/types';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

type RefundImpl = (input: PaymentRefundInput) => Promise<PaymentRefundResult>;

function fakeProvider(opts: { refund?: RefundImpl } = {}) {
  const refundCalls: PaymentRefundInput[] = [];
  const provider: PaymentProvider = {
    name: 'iyzico',
    isConfigured: () => true,
    createCheckoutSession: async () => {
      throw new Error('not used');
    },
    verifyCallback: async () => {
      throw new Error('not used');
    },
    refundPayment: async (input) => {
      refundCalls.push(input);
      return (opts.refund ?? (async () => ({ ok: true, outcome: 'succeeded', providerRefundId: `r-${refundCalls.length}` })))(input);
    }
  };
  return { provider, refundCalls };
}

suite('iade bütünlüğü R4–R8 (gerçek PostgreSQL)', () => {
  let admin: PrismaClient;
  const tag = `rint${Date.now()}`;
  let base: { user: string; organizer: string; event: string };
  let seq = 0;

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    admin = new PrismaClient({ datasourceUrl: url });
    const user = await admin.user.create({
      data: { firebaseUid: `${tag}-uid`, email: `${tag}@example.test`, displayName: 'RINT' }
    });
    const organizer = await admin.organizer.create({
      data: { slug: `${tag}-org`, name: 'RINT Org', description: 'x', ownerId: user.id }
    });
    const city = await admin.city.create({ data: { slug: `${tag}-city`, name: 'RINT City' } });
    const category = await admin.category.create({ data: { slug: `${tag}-cat`, name: 'RINT Cat' } });
    const start = new Date(Date.now() + 7 * 864e5);
    const event = await admin.event.create({
      data: {
        slug: `${tag}-event`, title: 'RINT Event', description: 'x',
        organizerId: organizer.id, cityId: city.id, categoryId: category.id,
        coverImage: 'https://example.test/c.jpg', startDate: start,
        endDate: new Date(start.getTime() + 3 * 36e5), status: 'published'
      }
    });
    base = { user: user.id, organizer: organizer.id, event: event.id };
  });

  afterEach(async () => {
    const { __setRefundProviderResolverForTests, __setRefundTimeoutForTests } = await import('./refunds');
    __setRefundProviderResolverForTests(null);
    __setRefundTimeoutForTests(null);
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await admin?.$disconnect();
  });

  async function ticketType(price = 100, eventId = base.event) {
    return admin.ticketType.create({
      data: {
        eventId, name: `Tür ${++seq}`, price, quantity: 100, capacity: 100,
        saleStartDate: new Date(Date.now() - 864e5), saleEndDate: new Date(Date.now() + 6 * 864e5)
      }
    });
  }

  type Line = { ticketTypeId: string; quantity: number; unitPrice: number };

  /** Sipariş satırları + sipariş toplamları (indirim/kupon) ile bekleyen sipariş */
  async function pendingOrder(params: {
    lines: Line[];
    subtotal?: number;
    discount?: number;
    total?: number;
    provider?: string;
    eventId?: string;
    cartGroupId?: string;
  }) {
    const subtotal = params.subtotal ?? params.lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
    const discount = params.discount ?? 0;
    const total = params.total ?? Math.round((subtotal - discount) * 100) / 100;
    const order = await admin.order.create({
      data: {
        userId: base.user, eventId: params.eventId ?? base.event, organizerId: base.organizer,
        subtotal, discount, total,
        paymentProvider: params.provider ?? 'iyzico', status: 'pending', paymentSessionId: `tok-${++seq}`,
        expiresAt: new Date(Date.now() + 15 * 60e3),
        cartGroupId: params.cartGroupId ?? null,
        items: { create: params.lines }
      }
    });
    await admin.transaction.create({
      data: { orderId: order.id, organizerId: base.organizer, amount: total, status: 'pending', provider: 'iyzico' }
    });
    return order;
  }

  async function pay(orderId: string, paymentId: string, items?: Array<{ paymentTransactionId: string; itemId?: string; paidPriceMinor: number }>) {
    const { handleVerifiedPayment } = await import('./captures');
    const order = await admin.order.findUniqueOrThrow({ where: { id: orderId } });
    const res = await handleVerifiedPayment({
      provider: 'iyzico',
      verified: { orderId, providerPaymentId: paymentId, amount: order.total, currency: 'TRY', ...(items ? { items } : {}) }
    });
    expect(res.outcome).toBe('fulfilled');
    return res;
  }

  async function paidOrder(quantity: number, price = 100) {
    const tt = await ticketType(price);
    const order = await pendingOrder({ lines: [{ ticketTypeId: tt.id, quantity, unitPrice: price }] });
    await pay(order.id, `${tag}-p${++seq}`);
    const tickets = await admin.purchasedTicket.findMany({ where: { orderId: order.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    return { order, tt, tickets };
  }

  async function useFake(opts: { refund?: RefundImpl } = {}) {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const fake = fakeProvider(opts);
    __setRefundProviderResolverForTests(() => fake.provider);
    return fake;
  }

  const sold = async (ttId: string) => (await admin.ticketType.findUniqueOrThrow({ where: { id: ttId } })).sold;

  /** Ücretsiz / davetiye siparişi: doğrudan paid + biletler (PSP yok) */
  async function zeroOrder(provider: 'free' | 'invitation', quantity = 1) {
    const tt = await ticketType(0);
    const order = await admin.order.create({
      data: {
        userId: base.user, eventId: base.event, organizerId: base.organizer,
        subtotal: 0, total: 0, paymentProvider: provider, status: 'paid', paidAt: new Date(),
        items: { create: { ticketTypeId: tt.id, quantity, unitPrice: 0 } }
      }
    });
    await admin.ticketType.update({ where: { id: tt.id }, data: { sold: quantity } });
    const tickets = [];
    for (let i = 0; i < quantity; i++) {
      tickets.push(
        await admin.purchasedTicket.create({
          data: {
            orderId: order.id, ticketTypeId: tt.id, ticketCode: `${tag}-Z${++seq}`, userId: base.user,
            eventId: base.event, validationToken: `vt-${tag}-${seq}`
          }
        })
      );
    }
    return { order, tt, tickets };
  }

  // ── R4: parasız iptal kilitli ve koşullu ─────────────────────────

  it('R4 eşzamanlı iki parasız iptal: bilet bir kez iptal, stok bir kez geri eklenir', async () => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const { order, tt, tickets } = await paidOrder(2);
    expect(await sold(tt.id)).toBe(2);
    const req = () =>
      processOrderRefund({
        orderId: order.id, ticketIds: [tickets[0].id], cancelOnly: true,
        actorRole: 'admin', actorId: base.user, reason: 'Admin parasız iptal testi'
      }).catch((e: Error) => ({ ok: false, message: e.message }));
    const results = await Promise.all([req(), req(), req()]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await sold(tt.id)).toBe(1);
    expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: tickets[0].id } })).status).toBe('CANCELLED');
    expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: tickets[1].id } })).status).toBe('VALID');
  }, 30_000);

  it('R4 iade sahiplenmesi ile eşzamanlı parasız iptal: sahiplenilmiş bilet iptal edilmez, tek sonuç', async () => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    for (let i = 0; i < 4; i++) {
      const fake = await useFake({
        refund: async () => {
          await new Promise((r) => setTimeout(r, 50));
          return { ok: true, outcome: 'succeeded', providerRefundId: 'x' };
        }
      });
      const { order, tt, tickets } = await paidOrder(1);
      const [refund, cancel] = await Promise.all([
        processOrderRefund({ orderId: order.id, ticketIds: [tickets[0].id], actorRole: 'admin' })
          .catch((e: Error) => ({ ok: false, message: e.message })),
        processOrderRefund({
          orderId: order.id, ticketIds: [tickets[0].id], cancelOnly: true,
          actorRole: 'admin', actorId: base.user, reason: 'Admin parasız iptal testi'
        }).catch((e: Error) => ({ ok: false, message: e.message }))
      ]);
      const t = await admin.purchasedTicket.findUniqueOrThrow({ where: { id: tickets[0].id } });
      // Tam olarak biri kazanır
      expect([refund.ok, cancel.ok].filter(Boolean)).toHaveLength(1);
      if (refund.ok) {
        expect(t.status).toBe('REFUNDED');
        expect(t.deletedAt).toBeNull();
        expect(fake.refundCalls).toHaveLength(1);
      } else {
        expect(t.status).toBe('CANCELLED');
        expect(fake.refundCalls).toHaveLength(0);
        expect(await admin.paymentRefund.count({ where: { orderId: order.id, status: 'succeeded' } })).toBe(0);
      }
      expect(await sold(tt.id)).toBe(0); // stok tam bir kez geri eklendi
    }
  }, 60_000);

  it('R4 sonucu belirsiz iadede sahiplenilmiş bilet parasız iptal edilemez', async () => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    await useFake({ refund: async () => ({ ok: false, outcome: 'unknown', errorCode: 'TIMEOUT', error: 'zaman aşımı' }) });
    const { order, tt, tickets } = await paidOrder(2);
    const r = await processOrderRefund({ orderId: order.id, ticketIds: [tickets[0].id], actorRole: 'admin' });
    expect(r.outcome).toBe('unknown');
    const c = await processOrderRefund({
      orderId: order.id, ticketIds: [tickets[0].id], cancelOnly: true,
      actorRole: 'admin', actorId: base.user, reason: 'Admin parasız iptal testi'
    }).catch((e: Error) => ({ ok: false, message: e.message }));
    expect(c.ok).toBe(false);
    expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: tickets[0].id } })).status).toBe('REFUNDED');
    expect(await sold(tt.id)).toBe(2);
  }, 30_000);

  // ── R7: organizatör ücretli bileti parasız iptal edemez ─────────

  it('R7 organizatör ücretli bileti parasız iptal edemez: açık Türkçe hata, bilet ve stok değişmez', async () => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const { order, tt, tickets } = await paidOrder(2);
    const r = await processOrderRefund({
      orderId: order.id, ticketIds: [tickets[0].id], cancelOnly: true,
      actorRole: 'organizer', actorId: base.user, reason: 'Organizatör bilet iptali'
    });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Ücretli biletler parasız iptal edilemez/);
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'VALID' } })).toBe(2);
    expect(await sold(tt.id)).toBe(2);
    // Rol verilmeyen çağrı da (varsayılan) reddedilir — fail-closed
    const r2 = await processOrderRefund({ orderId: order.id, ticketIds: [tickets[0].id], cancelOnly: true });
    expect(r2.ok).toBe(false);
  }, 30_000);

  it('R7 davetiye ve ücretsiz biletler organizatör tarafından parasız iptal edilebilir', async () => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    for (const provider of ['invitation', 'free'] as const) {
      const { order, tt, tickets } = await zeroOrder(provider, 2);
      const r = await processOrderRefund({
        orderId: order.id, ticketIds: [tickets[0].id], cancelOnly: true, actorRole: 'organizer', actorId: base.user
      });
      expect(r).toMatchObject({ ok: true, mode: 'tickets_only' });
      expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: tickets[0].id } })).status).toBe('CANCELLED');
      expect(await sold(tt.id)).toBe(1);
    }
  }, 30_000);

  it('R7 admin ücretli bileti yalnızca açık gerekçe ve denetim kaydıyla parasız iptal eder', async () => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const { order, tt, tickets } = await paidOrder(1);
    const noReason = await processOrderRefund({
      orderId: order.id, ticketIds: [tickets[0].id], cancelOnly: true, actorRole: 'admin', actorId: base.user
    });
    expect(noReason.ok).toBe(false);
    expect(noReason.message).toMatch(/gerekçe/);
    expect(await admin.accountingAuditLog.count({ where: { entityId: order.id } })).toBe(0);
    const ok = await processOrderRefund({
      orderId: order.id, ticketIds: [tickets[0].id], cancelOnly: true, actorRole: 'admin',
      actorId: base.user, reason: 'Etkinlik alanı değişti, müşteri ile anlaşıldı'
    });
    expect(ok.ok).toBe(true);
    expect(await sold(tt.id)).toBe(0);
    const log = await admin.accountingAuditLog.findFirstOrThrow({
      where: { entityId: order.id, action: 'order.paid_tickets_cancelled_without_refund' }
    });
    expect(log.actorRole).toBe('admin');
    expect(log.actorId).toBe(base.user);
    expect(log.after).toMatchObject({ reason: 'Etkinlik alanı değişti, müşteri ile anlaşıldı', ticketIds: [tickets[0].id] });
  }, 30_000);
});
