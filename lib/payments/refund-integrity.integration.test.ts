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
import type { AdminAccessContext, AdminPermission } from '@/lib/auth/admin-permissions';

// after(): görevler toplanır; yalnızca flushAfter() ile çalıştırılır
const afterTasks: Array<() => unknown> = [];
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (fn: () => unknown) => {
    afterTasks.push(fn);
  }
}));
// İade e-postası gönderilmez
vi.mock('@/lib/email/send-refund-email', () => ({ sendRefundNotificationEmail: vi.fn(async () => undefined) }));
async function flushAfter() {
  while (afterTasks.length) await afterTasks.shift()!();
}
// Admin route testi: oturum çerezi yok
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
  headers: async () => new Headers()
}));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

type RefundImpl = (input: PaymentRefundInput) => Promise<PaymentRefundResult>;

type HistoryMode = 'ok' | 'fail' | 'throw' | 'none';

function fakeProvider(opts: { refund?: RefundImpl; history?: HistoryMode } = {}) {
  const refundCalls: PaymentRefundInput[] = [];
  const historyCalls: Array<{ orderId: string; paymentId: string }> = [];
  const mode = opts.history ?? 'none';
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
    },
    ...(mode === 'none'
      ? {}
      : {
          verifyRefundHistory: async (input: { orderId: string; paymentId: string }) => {
            historyCalls.push(input);
            if (mode === 'throw') throw new Error('rapor servisi erişilemedi');
            return mode === 'ok'
              ? { ok: true as const }
              : { ok: false as const, error: "Sağlayıcıda bu ödeme için iade kaydı var (panel)" };
          }
        })
  };
  return { provider, refundCalls, historyCalls };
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
    afterTasks.length = 0;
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

  async function useFake(opts: { refund?: RefundImpl; history?: HistoryMode } = {}) {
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

  // ── Banka (EFT) iade talebi: aşamalar, atomik geçiş, yetki ──────

  function actor(permissions: AdminPermission[]): AdminAccessContext {
    return { userId: base.user, role: 'ROLE_ADMIN', isSuperAdmin: false, permissions } as AdminAccessContext;
  }
  const FULL: AdminPermission[] = ['orders.refund', 'accounting.manage'];
  const IBAN = { accountHolder: 'Test Kişi', iban: 'TR330006100519786457841326' };

  /** Kart iadesi kapalı (istek gönderilmedi) → banka talebine devir */
  async function bankHandoffOrder(quantity = 1, ticketCount?: number) {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = await useFake({
      refund: async () => ({ ok: false, outcome: 'failed', errorCode: 'CARD_REFUND_DISABLED', error: 'kapalı' }),
      history: 'ok'
    });
    const paid = await paidOrder(quantity);
    const ids = ticketCount ? paid.tickets.slice(0, ticketCount).map((t) => t.id) : undefined;
    const r = await processOrderRefund({ orderId: paid.order.id, ticketIds: ids, bankDetails: IBAN, actorRole: 'admin', actorId: base.user });
    return { ...paid, r, fake };
  }

  it('banka talebi açılması tamamlanmış iade değildir: biletler kapalı, sipariş paid, işlem refunded değil', async () => {
    const { order, tt, r } = await bankHandoffOrder(2);
    expect(r.ok).toBe(true);
    expect(r.bankRefundRequestId).toBeTruthy();
    const o = await admin.order.findUniqueOrThrow({ where: { id: order.id }, include: { transactions: true } });
    expect(o.status).toBe('paid');
    expect(o.transactions.every((t) => t.status !== 'refunded')).toBe(true);
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'REFUNDED' } })).toBe(2);
    expect(await sold(tt.id)).toBe(0);
    const bank = await admin.bankRefundRequest.findUniqueOrThrow({ where: { id: r.bankRefundRequestId! } });
    expect(bank.status).toBe('pending');
    expect(bank.metadata).toMatchObject({ stage: 'approved', amountMinor: 20000 });
    // Muhasebe tetiklenmedi
    expect(await admin.accountingAuditLog.count({ where: { entityId: order.id, action: 'refund.processed' } })).toBe(0);
  }, 30_000);

  it('banka talebi geçişleri: izin haritası, yetki, EFT referansı; completed sonrası sipariş refunded + muhasebe', async () => {
    const { transitionBankRefundRequest } = await import('@/lib/services/bank-refund');
    const { order, r } = await bankHandoffOrder(1);
    const id = r.bankRefundRequestId!;
    const code = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e.code ?? 'OTHER');
    // approved → completed atlanamaz
    expect(await code(transitionBankRefundRequest({ id, to: 'completed', actor: actor(FULL), paymentRef: 'EFT-1234' }))).toBe('invalid_transition');
    // muhasebe yetkisi olmadan "gönderildi" işaretlenemez
    expect(await code(transitionBankRefundRequest({ id, to: 'sent', actor: actor(['orders.refund']) }))).toBe('forbidden');
    await transitionBankRefundRequest({ id, to: 'sent', actor: actor(FULL) });
    // sent → completed EFT referansı ister
    expect(await code(transitionBankRefundRequest({ id, to: 'completed', actor: actor(FULL) }))).toBe('evidence_required');
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('paid');
    const done = await transitionBankRefundRequest({ id, to: 'completed', actor: actor(FULL), paymentRef: 'EFT-1234' });
    expect(done.accountingDone).toBe(true);
    const bank = await admin.bankRefundRequest.findUniqueOrThrow({ where: { id } });
    expect(bank.status).toBe('completed');
    expect(bank.paymentRef).toBe('EFT-1234');
    expect(bank.metadata).toMatchObject({ stage: 'accounting_done' });
    const o = await admin.order.findUniqueOrThrow({ where: { id: order.id }, include: { transactions: true } });
    expect(o.status).toBe('refunded');
    expect(o.transactions.every((t) => t.status === 'refunded')).toBe(true);
    expect(await admin.accountingAuditLog.count({ where: { entityId: order.id, action: 'refund.processed' } })).toBe(1);
    // completed → pending (geri dönüş) yok; accounting_done yalnızca sistem
    expect(await code(transitionBankRefundRequest({ id, to: 'bank_pending', actor: actor(FULL) }))).toBe('invalid_transition');
    expect(await code(transitionBankRefundRequest({ id, to: 'accounting_done', actor: actor(FULL) }))).toBe('system_only');
    expect((await admin.bankRefundRequest.findUniqueOrThrow({ where: { id } })).status).toBe('completed');
  }, 30_000);

  it('banka talebi eşzamanlı completed: tek geçiş, muhasebe bir kez', async () => {
    const { transitionBankRefundRequest } = await import('@/lib/services/bank-refund');
    const { order, r } = await bankHandoffOrder(1);
    const id = r.bankRefundRequestId!;
    await transitionBankRefundRequest({ id, to: 'sent', actor: actor(FULL) });
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => transitionBankRefundRequest({ id, to: 'completed', actor: actor(FULL), paymentRef: 'EFT-9999' }))
    );
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await admin.accountingAuditLog.count({ where: { entityId: id, action: 'bank_refund.completed' } })).toBe(1);
    expect(await admin.accountingAuditLog.count({ where: { entityId: order.id, action: 'refund.processed' } })).toBe(1);
  }, 30_000);

  it('kısmi banka iadesi tamamlanınca sipariş paid kalır (aktif bilet var)', async () => {
    const { transitionBankRefundRequest } = await import('@/lib/services/bank-refund');
    const { order, r } = await bankHandoffOrder(2, 1);
    const id = r.bankRefundRequestId!;
    await transitionBankRefundRequest({ id, to: 'sent', actor: actor(FULL) });
    await transitionBankRefundRequest({ id, to: 'completed', actor: actor(FULL), paymentRef: 'EFT-5555' });
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('paid');
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'VALID' } })).toBe(1);
  }, 30_000);

  it('organizatör iade talebi: yetkisiz inceleme reddedilir; eşzamanlı iki onay tek iade başlatır', async () => {
    const { createOrganizerRefundRequest, reviewOrganizerRefundRequest } = await import('@/lib/services/bank-refund');
    const fake = await useFake({
      refund: async () => {
        await new Promise((res) => setTimeout(res, 50));
        return { ok: true, outcome: 'succeeded', providerRefundId: 'x' };
      }
    });
    const { order } = await paidOrder(1);
    const reqId = await createOrganizerRefundRequest({ orderId: order.id, organizerId: base.organizer, reason: 'müşteri talebi' });
    await expect(reviewOrganizerRefundRequest({ id: reqId, approve: true, actor: actor(['orders.view']) })).rejects.toThrow(/yetki/);
    expect((await admin.orderRefundRequest.findUniqueOrThrow({ where: { id: reqId } })).status).toBe('pending');
    const results = await Promise.allSettled([
      reviewOrganizerRefundRequest({ id: reqId, approve: true, actor: actor(['orders.refund']) }),
      reviewOrganizerRefundRequest({ id: reqId, approve: true, actor: actor(['orders.refund']) })
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(fake.refundCalls).toHaveLength(1);
    expect((await admin.orderRefundRequest.findUniqueOrThrow({ where: { id: reqId } })).status).toBe('completed');
  }, 30_000);

  it('banka iade ucu: oturumsuz PATCH reddedilir (401/403), durum değişmez', async () => {
    const { PATCH } = await import('@/app/api/admin/bank-refunds/route');
    const { NextRequest } = await import('next/server');
    const { r } = await bankHandoffOrder(1);
    const req = new NextRequest('https://admin.biletfeed.com/api/admin/bank-refunds', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', origin: 'https://admin.biletfeed.com' },
      body: JSON.stringify({ id: r.bankRefundRequestId, status: 'completed', paymentRef: 'EFT-1' })
    });
    const res = await PATCH(req);
    expect([401, 403]).toContain(res!.status);
    expect((await admin.bankRefundRequest.findUniqueOrThrow({ where: { id: r.bankRefundRequestId! } })).status).toBe('pending');
  }, 30_000);

  // ── EFT güvenliği: sağlayıcı iade geçmişi doğrulanmadan banka iadesi yok ──

  for (const mode of ['none', 'fail', 'throw'] as const) {
    it(`EFT güvenliği (${mode}): kart iadesi kapalıyken geçmiş doğrulanamazsa EFT açılmaz, iade manuel incelemede`, async () => {
      const { processOrderRefund } = await import('@/lib/services/order-refund');
      const { createBankRefundRequest } = await import('@/lib/services/bank-refund');
      const fake = await useFake({
        refund: async () => ({ ok: false, outcome: 'failed', errorCode: 'CARD_REFUND_DISABLED', error: 'kapalı' }),
        history: mode
      });
      const { order, tt, tickets } = await paidOrder(2);
      const r = await processOrderRefund({ orderId: order.id, ticketIds: [tickets[0].id], bankDetails: IBAN, actorRole: 'admin', actorId: base.user });
      expect(r).toMatchObject({ ok: false, outcome: 'manual_review' });
      expect(r.bankRefundRequestId).toBeUndefined();
      expect(await admin.bankRefundRequest.count({ where: { orderId: order.id } })).toBe(0);
      const row = await admin.paymentRefund.findUniqueOrThrow({ where: { id: r.refundId! } });
      expect(row).toMatchObject({ status: 'manual_review', errorCode: 'PROVIDER_HISTORY_UNVERIFIED' });
      // Bilet sahiplenilmiş kalır (yeniden satılmaz), stok değişmez
      expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: tickets[0].id } })).status).toBe('REFUNDED');
      expect(await sold(tt.id)).toBe(2);
      expect(fake.historyCalls).toHaveLength(mode === 'none' ? 0 : 1);
      // İnceleme açıkken yeni iade ve bağımsız EFT talebi açılamaz
      const again = await processOrderRefund({ orderId: order.id, ticketIds: [tickets[1].id], bankDetails: IBAN, actorRole: 'admin' });
      expect(again.ok).toBe(false);
      await expect(
        createBankRefundRequest({ orderId: order.id, amount: 100, ...IBAN, requestedBy: base.user })
      ).rejects.toThrow(/sonuçlanmamış/);
      expect(fake.refundCalls).toHaveLength(1);
      expect(await admin.bankRefundRequest.count({ where: { orderId: order.id } })).toBe(0);
    }, 30_000);
  }

  it('EFT güvenliği: geçmiş doğrulandıysa banka talebi açılır; doğrulama ödeme kimliğiyle yapılır', async () => {
    const { r, order, fake } = await bankHandoffOrder(1);
    expect(r.bankRefundRequestId).toBeTruthy();
    expect(fake.historyCalls).toEqual([{ orderId: order.id, paymentId: expect.any(String) }]);
    expect(fake.historyCalls[0].paymentId).toBe((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).paymentId);
  }, 30_000);

  it('EFT güvenliği: siparişte belirsiz kart iadesi varken mevcut banka talebi gönderilemez / onaylanamaz', async () => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const { transitionBankRefundRequest } = await import('@/lib/services/bank-refund');
    const { order, tickets, r } = await bankHandoffOrder(2, 1);
    expect(r.bankRefundRequestId).toBeTruthy();
    await useFake({ refund: async () => ({ ok: false, outcome: 'unknown', errorCode: 'TIMEOUT', error: 'zaman aşımı' }) });
    const u = await processOrderRefund({ orderId: order.id, ticketIds: [tickets[1].id], actorRole: 'admin' });
    expect(u.outcome).toBe('unknown');
    await expect(
      transitionBankRefundRequest({ id: r.bankRefundRequestId!, to: 'sent', actor: actor(FULL) })
    ).rejects.toMatchObject({ code: 'invalid_transition' });
    expect((await admin.bankRefundRequest.findUniqueOrThrow({ where: { id: r.bankRefundRequestId! } })).status).toBe('pending');
  }, 30_000);

  // ── R5: fiyat ağırlıklı iade tutarı (kuruş, en büyük kalan) ─────

  /** Çok satırlı / indirimli sipariş öde; biletleri deterministik sırada döndür */
  async function paidCustom(params: Parameters<typeof pendingOrder>[0]) {
    const order = await pendingOrder(params);
    await pay(order.id, `${tag}-c${++seq}`);
    const tickets = await admin.purchasedTicket.findMany({
      where: { orderId: order.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
    });
    return { order, tickets };
  }

  const refundOne = async (orderId: string, ticketIds: string[]) => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    return processOrderRefund({ orderId, ticketIds, actorRole: 'admin' });
  };

  it('R5 farklı fiyatlı bilet türleri: her bilet kendi ödenen tutarıyla iade edilir', async () => {
    const fake = await useFake();
    const vip = await ticketType(300);
    const gen = await ticketType(100);
    const { order, tickets } = await paidCustom({
      lines: [{ ticketTypeId: vip.id, quantity: 1, unitPrice: 300 }, { ticketTypeId: gen.id, quantity: 2, unitPrice: 100 }]
    });
    const g = tickets.filter((t) => t.ticketTypeId === gen.id);
    const v = tickets.find((t) => t.ticketTypeId === vip.id)!;
    expect((await refundOne(order.id, [g[0].id])).ok).toBe(true);
    expect((await refundOne(order.id, [v.id])).ok).toBe(true);
    expect((await refundOne(order.id, [g[1].id])).ok).toBe(true);
    expect(fake.refundCalls.map((c) => c.amount)).toEqual([100, 300, 100]); // eski hesap: 166,67 × 3
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('refunded');
  }, 30_000);

  it('R5 sabit kupon: indirim biletlere orantılı dağıtılır (300+100, 50 TL kupon → 262,50 / 87,50)', async () => {
    const fake = await useFake();
    const vip = await ticketType(300);
    const gen = await ticketType(100);
    const { order, tickets } = await paidCustom({
      lines: [{ ticketTypeId: vip.id, quantity: 1, unitPrice: 300 }, { ticketTypeId: gen.id, quantity: 1, unitPrice: 100 }],
      discount: 50
    });
    expect(order.total).toBe(350);
    const g = tickets.find((t) => t.ticketTypeId === gen.id)!;
    const v = tickets.find((t) => t.ticketTypeId === vip.id)!;
    expect((await refundOne(order.id, [g.id])).ok).toBe(true);
    expect((await refundOne(order.id, [v.id])).ok).toBe(true);
    expect(fake.refundCalls.map((c) => c.amount)).toEqual([87.5, 262.5]);
  }, 30_000);

  it('R5 yüzde indirim (birim fiyata gömülü): 3 × 84,99 → her bilet 84,99', async () => {
    const fake = await useFake();
    const tt = await ticketType(99.99);
    const { order, tickets } = await paidCustom({ lines: [{ ticketTypeId: tt.id, quantity: 3, unitPrice: 84.99 }] });
    expect((await refundOne(order.id, [tickets[0].id])).ok).toBe(true);
    expect(fake.refundCalls[0].amount).toBe(84.99);
  }, 30_000);

  it('R5 BOGO (3 bilet, 2 ücretli × 100 TL): kısmi iadeler 66,67 + 66,67 + 66,66 = 200 TL', async () => {
    const fake = await useFake();
    const tt = await ticketType(100);
    const { order, tickets } = await paidCustom({
      lines: [{ ticketTypeId: tt.id, quantity: 3, unitPrice: 66.67 }], subtotal: 200, total: 200
    });
    for (const t of tickets) expect((await refundOne(order.id, [t.id])).ok).toBe(true);
    expect(fake.refundCalls.map((c) => c.amount)).toEqual([66.67, 66.67, 66.66]);
    const sum = await admin.paymentRefund.aggregate({ where: { orderId: order.id, status: 'succeeded' }, _sum: { amountMinor: true } });
    expect(sum._sum?.amountMinor).toBe(20000);
  }, 30_000);

  it('R5 yuvarlama + önceki kısmi iade: 100 TL / 3 bilet → 33,34 + 33,33 + 33,33, toplam tahsilatı aşmaz', async () => {
    const fake = await useFake();
    const tt = await ticketType(33.33);
    const { order, tickets } = await paidCustom({
      lines: [{ ticketTypeId: tt.id, quantity: 3, unitPrice: 33.33 }], subtotal: 100, total: 100
    });
    expect((await refundOne(order.id, [tickets[0].id])).ok).toBe(true);
    expect((await refundOne(order.id, [tickets[1].id, tickets[2].id])).ok).toBe(true);
    expect(fake.refundCalls.map((c) => c.amount)).toEqual([33.34, 66.66]);
    const sum = await admin.paymentRefund.aggregate({ where: { orderId: order.id, status: 'succeeded' }, _sum: { amountMinor: true } });
    expect(sum._sum?.amountMinor).toBe(10000);
  }, 30_000);

  it('R5 güvenilir kırılımı olmayan eski sipariş: tahmin yok, manual_review, PSP çağrılmaz, bilet değişmez', async () => {
    const fake = await useFake();
    const tt = await ticketType(100);
    const { order, tickets } = await paidCustom({ lines: [{ ticketTypeId: tt.id, quantity: 2, unitPrice: 100 }] });
    // Defter öncesi sipariş: satır kırılımı yok
    await admin.orderItem.deleteMany({ where: { orderId: order.id } });
    const r = await refundOne(order.id, [tickets[0].id]);
    expect(r).toMatchObject({ ok: false, outcome: 'manual_review' });
    expect(fake.refundCalls).toHaveLength(0);
    expect(await admin.paymentRefund.count({ where: { orderId: order.id } })).toBe(0);
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'VALID' } })).toBe(2);
    expect(await admin.accountingAuditLog.count({ where: { entityId: order.id, action: 'refund.manual_review_required' } })).toBe(1);
  }, 30_000);

  // ── R6: kırılım dağıtımı yalnızca bu siparişin kalemlerinden ─────

  /** İki etkinlik, iki organizatör, tek ödeme (sepet grubu) */
  async function paidCart(opts: { withItemIds?: boolean } = {}) {
    const { handleVerifiedPayment } = await import('./captures');
    const { randomUUID } = await import('node:crypto');
    const owner2 = await admin.user.create({
      data: { firebaseUid: `${tag}-o${++seq}`, email: `${tag}-o${seq}@example.test`, displayName: 'O2' }
    });
    const org2 = await admin.organizer.create({
      data: { slug: `${tag}-org2-${seq}`, name: 'Org 2', description: 'x', ownerId: owner2.id }
    });
    const ev1 = await admin.event.findUniqueOrThrow({ where: { id: base.event } });
    const ev2 = await admin.event.create({
      data: {
        slug: `${tag}-ev2-${seq}`, title: 'Ev 2', description: 'x', organizerId: org2.id,
        cityId: ev1.cityId, categoryId: ev1.categoryId, coverImage: 'https://example.test/c.jpg',
        startDate: ev1.startDate, endDate: ev1.endDate, status: 'published'
      }
    });
    const ttA = await ticketType(100);
    const ttB = await ticketType(50, ev2.id);
    const cartGroupId = randomUUID();
    const a = await pendingOrder({ lines: [{ ticketTypeId: ttA.id, quantity: 1, unitPrice: 100 }], cartGroupId });
    const b = await admin.order.create({
      data: {
        userId: base.user, eventId: ev2.id, organizerId: org2.id, subtotal: 50, total: 50,
        // Sepet kardeşleri aynı sağlayıcı oturumunu paylaşır (cart-checkout gibi);
        // aksi halde sağlayıcı/oturum bağı haklı olarak manual_review verir.
        paymentProvider: 'iyzico', paymentSessionId: a.paymentSessionId, status: 'pending', cartGroupId,
        expiresAt: new Date(Date.now() + 15 * 60e3),
        items: { create: { ticketTypeId: ttB.id, quantity: 1, unitPrice: 50 } }
      }
    });
    const pid = `${tag}-cart${++seq}`;
    const items = [
      { paymentTransactionId: `${pid}-txA`, paidPriceMinor: 10000, ...(opts.withItemIds === false ? {} : { itemId: ttA.id }) },
      { paymentTransactionId: `${pid}-txB`, paidPriceMinor: 5000, ...(opts.withItemIds === false ? {} : { itemId: ttB.id }) }
    ];
    const res = await handleVerifiedPayment({
      provider: 'iyzico',
      verified: { orderId: a.id, providerPaymentId: pid, amount: 150, currency: 'TRY', items }
    });
    expect(res.outcome).toBe('fulfilled');
    const bTickets = await admin.purchasedTicket.findMany({ where: { orderId: b.id } });
    expect(bTickets).toHaveLength(1);
    return { a, b, pid, bTickets };
  }

  it('R6 çok etkinlikli sepet: B siparişinin iadesi yalnızca B kırılımından (A kırılımı kullanılmaz)', async () => {
    vi.stubEnv('IYZICO_MULTI_ITEM_REFUND_ENABLED', 'true');
    const fake = await useFake();
    const { b, pid } = await paidCart();
    const r = await refundOne(b.id, (await admin.purchasedTicket.findMany({ where: { orderId: b.id } })).map((t) => t.id));
    expect(r.ok).toBe(true);
    expect(fake.refundCalls.map((c) => [c.paymentTransactionId, c.amount])).toEqual([[`${pid}-txB`, 50]]);
    const items = await admin.paymentRefundItem.findMany({ where: { refund: { orderId: b.id } } });
    expect(items.map((i) => i.paymentTransactionId)).toEqual([`${pid}-txB`]);
  }, 30_000);

  it('R6 çok kırılım bayrağı varsayılan kapalı: sepet siparişi iadesi gönderilmez', async () => {
    const fake = await useFake();
    const { b } = await paidCart();
    const r = await refundOne(b.id, (await admin.purchasedTicket.findMany({ where: { orderId: b.id } })).map((t) => t.id));
    expect(r.ok).toBe(false);
    expect(fake.refundCalls).toHaveLength(0);
    expect((await admin.paymentRefund.findFirstOrThrow({ where: { orderId: b.id } })).errorCode).toBe('MULTI_ITEM_V1_UNSUPPORTED');
  }, 30_000);

  it('R6 kırılım ↔ sipariş eşlemesi kanıtlanamazsa (kalem kimliği yok): iade başlatılmaz, manual_review', async () => {
    vi.stubEnv('IYZICO_MULTI_ITEM_REFUND_ENABLED', 'true');
    const fake = await useFake();
    const { b, bTickets } = await paidCart({ withItemIds: false });
    const r = await refundOne(b.id, bTickets.map((t) => t.id));
    expect(r).toMatchObject({ ok: false, outcome: 'manual_review' });
    expect(fake.refundCalls).toHaveLength(0);
    expect(await admin.paymentRefund.count({ where: { orderId: b.id } })).toBe(0);
    expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: bTickets[0].id } })).status).toBe('VALID');
  }, 30_000);

  // ── Kısmi iadede hakediş düzeltmesi → inceleme kuyruğu ──────────

  async function payoutFor(orderId: string, data: { status: 'scheduled' | 'paid'; gross: number; commission: number }) {
    return admin.organizerPayout.create({
      data: {
        orderId, organizerId: base.organizer, eventId: base.event,
        grossAmount: data.gross, commissionAmount: data.commission, netAmount: data.gross - data.commission,
        status: data.status, ...(data.status === 'paid' ? { paidAt: new Date(), paymentRef: 'HAVALE-1' } : {})
      }
    });
  }

  it('kısmi iade: hakediş düzeltmesi inceleme kuyruğunda, hakediş tutarı otomatik değişmez, tekrar kaydedilmez', async () => {
    const { classifyPayout, hasPendingRefundAdjustment } = await import('@/lib/accounting/payout-review');
    const { runRefundAccounting } = await import('@/lib/services/order-refund');
    await useFake();
    const { order, tickets } = await paidOrder(4); // 400 TL
    const payout = await payoutFor(order.id, { status: 'scheduled', gross: 400, commission: 40 });
    const r = await refundOne(order.id, [tickets[0].id]);
    expect(r).toMatchObject({ ok: true, mode: 'partial' });
    await flushAfter();
    const p = await admin.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } });
    expect(p.status).toBe('scheduled');
    expect(p.netAmount).toBe(360);
    const adj = (p.metadata as { refundAdjustments: Array<Record<string, unknown>> }).refundAdjustments;
    expect(adj).toHaveLength(1);
    expect(adj[0]).toMatchObject({
      key: `refund:${r.refundId}`, refundedMinor: 10000, grossAdjMinor: 10000,
      commissionAdjMinor: 1000, netAdjMinor: 9000, status: 'pending_review', payoutStatusAtRecord: 'scheduled'
    });
    // Aynı iade için ikinci çağrı yeni kayıt açmaz
    await runRefundAccounting({ orderId: order.id, partial: true, refundKey: `refund:${r.refundId}`, refundedMinor: 10000 });
    const again = await admin.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } });
    expect((again.metadata as { refundAdjustments: unknown[] }).refundAdjustments).toHaveLength(1);
    // Hakediş inceleme sınıflandırması: ödenebilir değil, inceleme gerekli
    const review = classifyPayout({
      payoutStatus: again.status, orderStatus: 'paid', paymentProvider: 'iyzico', grossAmount: again.grossAmount,
      paymentRef: again.paymentRef, invoices: [{ status: 'issued', type: 'e_arsiv' }],
      refundAdjustmentPending: hasPendingRefundAdjustment(again.metadata)
    });
    expect(review).toEqual({ category: 'needs_review', reasons: ['refund_adjustment_pending'] });
    expect(await admin.accountingAuditLog.count({ where: { entityId: payout.id, action: 'payout.refund_adjustment_queued' } })).toBe(1);
  }, 30_000);

  it('ödenmiş hakedişte iade: otomatik geri alma/tahsilat yok, hakediş paid kalır, düzeltme incelemede', async () => {
    const { classifyPayout, hasPendingRefundAdjustment } = await import('@/lib/accounting/payout-review');
    await useFake();
    const { order } = await paidOrder(2); // 200 TL
    const payout = await payoutFor(order.id, { status: 'paid', gross: 200, commission: 20 });
    const r = await refundOne(order.id, (await admin.purchasedTicket.findMany({ where: { orderId: order.id } })).map((t) => t.id));
    expect(r).toMatchObject({ ok: true, mode: 'full' });
    await flushAfter();
    const p = await admin.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } });
    expect(p).toMatchObject({ status: 'paid', netAmount: 180, paymentRef: 'HAVALE-1' });
    const adj = (p.metadata as { refundAdjustments: Array<Record<string, unknown>> }).refundAdjustments;
    expect(adj).toHaveLength(1);
    expect(adj[0]).toMatchObject({ grossAdjMinor: 20000, commissionAdjMinor: 2000, netAdjMinor: 18000, payoutStatusAtRecord: 'paid' });
    expect(await admin.organizerPayout.count({ where: { orderId: order.id } })).toBe(1);
    expect(await admin.bankRefundRequest.count({ where: { orderId: order.id } })).toBe(0);
    expect(
      classifyPayout({
        payoutStatus: 'paid', orderStatus: 'refunded', paymentProvider: 'iyzico', grossAmount: 200,
        paymentRef: p.paymentRef, invoices: [], refundAdjustmentPending: hasPendingRefundAdjustment(p.metadata)
      })
    ).toEqual({ category: 'needs_review', reasons: ['paid_payout_refund_adjustment'] });
  }, 30_000);

  it('kısmi banka iadesi: hakediş düzeltmesi yalnızca EFT completed olunca kuyruğa girer', async () => {
    const { transitionBankRefundRequest } = await import('@/lib/services/bank-refund');
    const { order, r } = await bankHandoffOrder(2, 1);
    const payout = await payoutFor(order.id, { status: 'scheduled', gross: 200, commission: 20 });
    await flushAfter();
    const meta0 = (await admin.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } })).metadata as Record<string, unknown>;
    expect(meta0.refundAdjustments).toBeUndefined();
    await transitionBankRefundRequest({ id: r.bankRefundRequestId!, to: 'sent', actor: actor(FULL) });
    await transitionBankRefundRequest({ id: r.bankRefundRequestId!, to: 'completed', actor: actor(FULL), paymentRef: 'EFT-7777' });
    const p = await admin.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } });
    expect((p.metadata as { refundAdjustments: Array<Record<string, unknown>> }).refundAdjustments).toEqual([
      expect.objectContaining({ key: `bank:${r.bankRefundRequestId}`, grossAdjMinor: 10000, netAdjMinor: 9000 })
    ]);
    expect(p.status).toBe('scheduled');
  }, 30_000);

  // ── R8: iade sahiplenmesi ↔ QR okutma yarışı ─────────────────────

  async function scan(ticketCode: string) {
    const { validateTicketInput } = await import('@/lib/services/ticket-validation');
    return validateTicketInput({ ticketCode, scannerUid: `${tag}-scanner`, scannerOrganizerId: base.organizer, markUsed: true });
  }

  it('R8 aynı bilette eşzamanlı iade ve kapı okutması: tek tutarlı sonuç (giriş XOR iade)', async () => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const seen = { scan: 0, refund: 0 };
    for (let i = 0; i < 8; i++) {
      const fake = await useFake({
        refund: async () => {
          await new Promise((res) => setTimeout(res, 20));
          return { ok: true, outcome: 'succeeded', providerRefundId: 'x' };
        }
      });
      const { order, tickets } = await paidOrder(1);
      const t0 = tickets[0];
      const [refund, gate] = await Promise.all([
        processOrderRefund({ orderId: order.id, ticketIds: [t0.id], actorRole: 'admin' })
          .catch((e: Error) => ({ ok: false, message: e.message, outcome: undefined })),
        scan(t0.ticketCode)
      ]);
      const t = await admin.purchasedTicket.findUniqueOrThrow({ where: { id: t0.id } });
      const succeeded = await admin.paymentRefund.count({ where: { orderId: order.id, status: 'succeeded' } });
      if (gate.status === 'VALID') {
        seen.scan += 1;
        expect(refund.ok).toBe(false);
        expect(t.status).toBe('USED');
        expect(t.entryCount).toBe(1);
        expect(succeeded).toBe(0);
        expect(fake.refundCalls).toHaveLength(0);
      } else {
        seen.refund += 1;
        expect(gate.status).toBe('REFUNDED');
        expect(refund.ok).toBe(true);
        expect(t.status).toBe('REFUNDED');
        expect(t.entryCount).toBe(0);
        expect(succeeded).toBe(1);
        expect(fake.refundCalls).toHaveLength(1);
      }
    }
    expect(seen.scan + seen.refund).toBe(8);
  }, 90_000);

  it('R8 okutma önce: kullanılmış bilet iade edilmez; iade önce: okutma REFUNDED reddi', async () => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = await useFake();
    const a = await paidOrder(2);
    expect((await scan(a.tickets[0].ticketCode)).status).toBe('VALID');
    const r1 = await processOrderRefund({ orderId: a.order.id, ticketIds: [a.tickets[0].id], actorRole: 'admin' })
      .catch((e: Error) => ({ ok: false, message: e.message }));
    expect(r1.ok).toBe(false);
    expect(fake.refundCalls).toHaveLength(0);
    const b = await paidOrder(1);
    expect((await processOrderRefund({ orderId: b.order.id, ticketIds: [b.tickets[0].id], actorRole: 'admin' })).ok).toBe(true);
    expect((await scan(b.tickets[0].ticketCode)).status).toBe('REFUNDED');
    expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: b.tickets[0].id } })).entryCount).toBe(0);
  }, 30_000);

  it('R8 çok girişli etkinlikte okutulmuş (VALID, entryCount>0) bilet para iadesine alınmaz', async () => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = await useFake();
    await admin.event.update({ where: { id: base.event }, data: { entryPolicy: 'multiple' } });
    try {
      const { order, tickets } = await paidOrder(2);
      expect((await scan(tickets[0].ticketCode)).status).toBe('VALID');
      const t = await admin.purchasedTicket.findUniqueOrThrow({ where: { id: tickets[0].id } });
      expect(t).toMatchObject({ status: 'VALID', entryCount: 1 });
      const r = await processOrderRefund({ orderId: order.id, ticketIds: [tickets[0].id], actorRole: 'admin' });
      expect(r.ok).toBe(false);
      expect(fake.refundCalls).toHaveLength(0);
      expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: tickets[0].id } })).status).toBe('VALID');
    } finally {
      await admin.event.update({ where: { id: base.event }, data: { entryPolicy: 'single' } });
    }
  }, 30_000);
});
