/**
 * GÖREV 02 — Finansal bütünlük regresyon testleri (gerçek PostgreSQL, sahte PSP).
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=postgresql://... DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * Gerçek para, gerçek müşteri veya production siparişi KULLANILMAZ: PSP,
 * çağrıları sayan enjekte edilmiş bir sahte sağlayıcıdır.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { PaymentProvider, PaymentRefundInput, PaymentRefundResult, PaymentVerifyResult } from '@/lib/payments/types';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));
// Admin route testi: oturum çerezi yok
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
  headers: async () => new Headers()
}));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

type RefundImpl = (input: PaymentRefundInput) => Promise<PaymentRefundResult>;

function fakeProvider(opts: {
  refund?: RefundImpl;
  retrieve?: (order: { id: string; paymentSessionId: string | null }) => Promise<PaymentVerifyResult | null>;
}) {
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
    },
    ...(opts.retrieve ? { retrieveCheckoutStatus: opts.retrieve } : {})
  };
  return { provider, refundCalls };
}

suite('GÖREV 02 finansal bütünlük (gerçek PostgreSQL)', () => {
  let admin: PrismaClient;
  const tag = `fin${Date.now()}`;
  let base: { user: string; organizer: string; event: string };
  let seq = 0;

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    admin = new PrismaClient({ datasourceUrl: url });
    const user = await admin.user.create({
      data: { firebaseUid: `${tag}-uid`, email: `${tag}@example.test`, displayName: 'FIN' }
    });
    const organizer = await admin.organizer.create({
      data: { slug: `${tag}-org`, name: 'FIN Org', description: 'x', ownerId: user.id }
    });
    const city = await admin.city.create({ data: { slug: `${tag}-city`, name: 'FIN City' } });
    const category = await admin.category.create({ data: { slug: `${tag}-cat`, name: 'FIN Cat' } });
    const start = new Date(Date.now() + 7 * 864e5);
    const event = await admin.event.create({
      data: {
        slug: `${tag}-event`, title: 'FIN Event', description: 'x',
        organizerId: organizer.id, cityId: city.id, categoryId: category.id,
        coverImage: 'https://example.test/c.jpg', startDate: start,
        endDate: new Date(start.getTime() + 3 * 36e5), status: 'published'
      }
    });
    base = { user: user.id, organizer: organizer.id, event: event.id };
  });

  afterEach(async () => {
    const { __setRefundProviderResolverForTests, __setRefundTimeoutForTests } = await import('./refunds');
    const { __setReconciliationProviderResolverForTests } = await import('./reconciliation');
    __setRefundProviderResolverForTests(null);
    __setRefundTimeoutForTests(null);
    __setReconciliationProviderResolverForTests(null);
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await admin?.$disconnect();
  });

  async function ticketType(capacity = 100, price = 100) {
    return admin.ticketType.create({
      data: {
        eventId: base.event, name: `Genel ${++seq}`, price, quantity: capacity, capacity,
        saleStartDate: new Date(Date.now() - 864e5), saleEndDate: new Date(Date.now() + 6 * 864e5)
      }
    });
  }

  async function newUser() {
    const n = ++seq;
    return admin.user.create({
      data: { firebaseUid: `${tag}-u${n}`, email: `${tag}-u${n}@example.test`, displayName: `U${n}` }
    });
  }

  async function pendingOrder(params: { ticketTypeId: string; quantity: number; userId?: string; price?: number; seats?: string }) {
    const price = params.price ?? 100;
    const order = await admin.order.create({
      data: {
        userId: params.userId ?? base.user, eventId: base.event, organizerId: base.organizer,
        subtotal: price * params.quantity, total: price * params.quantity,
        paymentProvider: 'iyzico', status: 'pending', paymentSessionId: `tok-${++seq}`,
        expiresAt: new Date(Date.now() + 15 * 60e3),
        items: { create: { ticketTypeId: params.ticketTypeId, quantity: params.quantity, unitPrice: price } }
      }
    });
    await admin.transaction.create({
      data: {
        orderId: order.id, organizerId: base.organizer, amount: order.total, status: 'pending',
        provider: 'iyzico', providerRef: params.seats ?? null
      }
    });
    return order;
  }

  async function pay(orderId: string, paymentId: string, amount?: number) {
    const { handleVerifiedPayment } = await import('./captures');
    const order = await admin.order.findUniqueOrThrow({ where: { id: orderId } });
    return handleVerifiedPayment({
      provider: 'iyzico',
      verified: { orderId, providerPaymentId: paymentId, amount: amount ?? order.total, currency: 'TRY' }
    });
  }

  async function paidOrder(quantity: number, price = 100) {
    const tt = await ticketType(100, price);
    const order = await pendingOrder({ ticketTypeId: tt.id, quantity, price });
    const res = await pay(order.id, `${tag}-p${++seq}`);
    expect(res.outcome).toBe('fulfilled');
    return { order, tt };
  }

  // ── Ödeme sonrası stok / tahsilat ────────────────────────────────

  it('son bilet için eşzamanlı ödeme: biri biletlenir, diğeri refund_required (para sahipsiz kalmaz)', async () => {
    const tt = await ticketType(1);
    const u2 = await newUser();
    const a = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const b = await pendingOrder({ ticketTypeId: tt.id, quantity: 1, userId: u2.id });
    const results = await Promise.all([pay(a.id, `${tag}-last-a`), pay(b.id, `${tag}-last-b`)]);
    const outcomes = results.map((r) => r.outcome).sort();
    expect(outcomes).toEqual(['fulfilled', 'refund_required']);
    expect((await admin.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).sold).toBe(1);
    const caps = await admin.paymentCapture.findMany({ where: { orderId: { in: [a.id, b.id] } } });
    expect(caps).toHaveLength(2);
    expect(caps.map((c) => c.status).sort()).toEqual(['fulfilled', 'refund_required']);
    expect(caps.find((c) => c.status === 'refund_required')?.reason).toBe('insufficient_stock');
  }, 30_000);

  it('yetersiz stok: tahsilat refund_required, bilet yok, sipariş pending kalır', async () => {
    const tt = await ticketType(1);
    await admin.ticketType.update({ where: { id: tt.id }, data: { sold: 1 } });
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const r = await pay(o.id, `${tag}-nostock`);
    expect(r).toMatchObject({ outcome: 'refund_required', reason: 'insufficient_stock' });
    expect(await admin.purchasedTicket.count({ where: { orderId: o.id } })).toBe(0);
  }, 30_000);

  it('süresi dolmuş rezervasyon (iptal edilmiş sipariş) sonra ödenirse stok varsa biletlenir', async () => {
    const { failPendingOrder } = await import('@/lib/services/orders');
    const tt = await ticketType(5);
    const u = await newUser();
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1, userId: u.id });
    await failPendingOrder({ orderId: o.id, provider: 'iyzico' });
    const r = await pay(o.id, `${tag}-expired`);
    expect(r.outcome).toBe('fulfilled');
    expect((await admin.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('paid');
  }, 30_000);

  it('başarılı tahsilat sonrası DB kesintisi: tahsilat kayıtlı kalır (retry_later), mutabakat tamamlar', async () => {
    const { prisma } = await import('@/lib/db/prisma');
    const { runPaymentReconciliation } = await import('./reconciliation');
    const tt = await ticketType(5);
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 2 });
    // Bilet oluşturma işlemi kilit beklerken backend öldürülür
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    // FOR NO KEY UPDATE: tahsilat satırının FK kontrolünü (KEY SHARE) engellemez,
    // fulfillPaidOrder'ın FOR UPDATE'ini engeller → kesinti tam bilet oluşturma
    // aşamasında olur (tahsilat zaten kayıtlı).
    const lockTx = admin.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${o.id}::uuid FOR NO KEY UPDATE`;
      locked();
      await held;
    }, { timeout: 20_000 });
    await isLocked;
    await prisma.order.count();
    const pending = pay(o.id, `${tag}-dbdrop`);
    await new Promise((r) => setTimeout(r, 400));
    await admin.$queryRaw`
      SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`;
    const r = await pending;
    release();
    await lockTx;
    expect(r.outcome).toBe('retry_later');
    const cap = await admin.paymentCapture.findFirstOrThrow({ where: { orderId: o.id } });
    expect(cap.status).toBe('captured');
    expect(await admin.purchasedTicket.count({ where: { orderId: o.id } })).toBe(0);

    // Mutabakat: gecikme penceresini atlamak için zamanı ileri al
    await runPaymentReconciliation(new Date(Date.now() + 5 * 60e3));
    expect((await admin.paymentCapture.findUniqueOrThrow({ where: { id: cap.id } })).status).toBe('fulfilled');
    expect(await admin.purchasedTicket.count({ where: { orderId: o.id } })).toBe(2);
  }, 40_000);

  it('bilet oluşturma hatası (koltuk satılmış): refund_required, yarım bilet yok', async () => {
    const tt = await ticketType(10);
    const seatOwner = await paidOrder(1);
    await admin.purchasedTicket.updateMany({ where: { orderId: seatOwner.order.id }, data: { seatUnitId: 'Z9' } });
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1, seats: 'seats:Z9' });
    const r = await pay(o.id, `${tag}-seat`);
    expect(r).toMatchObject({ outcome: 'refund_required', reason: 'seat_sold' });
    expect(await admin.purchasedTicket.count({ where: { orderId: o.id } })).toBe(0);
    expect((await admin.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).sold).toBe(0);
  }, 30_000);

  it('duplicate callback: tek tahsilat satırı, tek bilet seti', async () => {
    const tt = await ticketType(10);
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 2 });
    const rs = await Promise.all(Array.from({ length: 4 }, () => pay(o.id, `${tag}-dupcb`)));
    expect(rs.every((r) => r.outcome === 'fulfilled')).toBe(true);
    expect(await admin.paymentCapture.count({ where: { providerPaymentId: `${tag}-dupcb` } })).toBe(1);
    expect(await admin.purchasedTicket.count({ where: { orderId: o.id } })).toBe(2);
  }, 30_000);

  it('aynı siparişe farklı ödeme kimliğiyle ikinci tahsilat → manual_review (sessizce yutulmaz)', async () => {
    const { order } = await paidOrder(1);
    const r = await pay(order.id, `${tag}-second-charge`);
    expect(r).toMatchObject({ outcome: 'manual_review', reason: 'duplicate_capture_for_order' });
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(1);
  }, 30_000);

  it('tutar uyuşmazlığı: bilet yok, tahsilat manual_review', async () => {
    const tt = await ticketType(10);
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const r = await pay(o.id, `${tag}-amount`, 1);
    expect(r.outcome).toBe('manual_review');
    expect((await admin.paymentCapture.findFirstOrThrow({ where: { orderId: o.id } })).status).toBe('manual_review');
    expect(await admin.purchasedTicket.count({ where: { orderId: o.id } })).toBe(0);
  }, 30_000);

  it('gecikmiş başarısız ödeme callback’i ödenmiş siparişi iptal etmez', async () => {
    const { failPendingOrder } = await import('@/lib/services/orders');
    const { order } = await paidOrder(1);
    await failPendingOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-latefail` });
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('paid');
  }, 30_000);

  it('aynı etkinliğe birden fazla geçerli sipariş: hepsi biletlenir, iade açılmaz', async () => {
    const tt = await ticketType(10);
    const a = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const b = await pendingOrder({ ticketTypeId: tt.id, quantity: 2 });
    expect((await pay(a.id, `${tag}-multi-a`)).outcome).toBe('fulfilled');
    expect((await pay(b.id, `${tag}-multi-b`)).outcome).toBe('fulfilled');
    expect(await admin.paymentRefund.count({ where: { orderId: { in: [a.id, b.id] } } })).toBe(0);
    const caps = await admin.paymentCapture.findMany({ where: { orderId: { in: [a.id, b.id] } } });
    expect(caps.every((c) => c.status === 'fulfilled')).toBe(true);
  }, 30_000);

  // ── Sağlayıcı / sipariş bağı ─────────────────────────────────────

  async function payWith(
    orderId: string,
    paymentId: string,
    over: { provider?: 'iyzico' | 'tosla'; sessionId?: string; currency?: string; amount?: number | null }
  ) {
    const { handleVerifiedPayment } = await import('./captures');
    const order = await admin.order.findUniqueOrThrow({ where: { id: orderId } });
    return handleVerifiedPayment({
      provider: over.provider ?? 'iyzico',
      verified: {
        orderId,
        providerPaymentId: paymentId,
        amount: over.amount === null ? undefined : (over.amount ?? order.total),
        currency: over.currency ?? 'TRY',
        ...(over.sessionId ? { sessionId: over.sessionId } : {})
      }
    });
  }

  it('bağ: iyzico siparişine geçerli Tosla callback’i → manual_review, bilet yok, sağlayıcı ezilmez', async () => {
    const tt = await ticketType(5);
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const r = await payWith(o.id, `${tag}-tosla-x`, { provider: 'tosla', amount: null });
    expect(r).toMatchObject({ outcome: 'manual_review', reason: 'binding:provider_mismatch' });
    const after = await admin.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(after.paymentProvider).toBe('iyzico');
    expect(after.status).toBe('pending');
    expect(after.paymentId).toBeNull();
    expect(await admin.purchasedTicket.count({ where: { orderId: o.id } })).toBe(0);
    const cap = await admin.paymentCapture.findFirstOrThrow({ where: { orderId: o.id } });
    expect(cap).toMatchObject({ provider: 'tosla', status: 'manual_review', reason: 'binding:provider_mismatch' });
    // Doğrudan fulfillPaidOrder çağrısı da reddedilir (savunma hattı)
    const { fulfillPaidOrder } = await import('@/lib/services/orders');
    await expect(
      fulfillPaidOrder({ orderId: o.id, provider: 'tosla', providerPaymentId: `${tag}-tosla-y` })
    ).rejects.toMatchObject({ code: 'provider_mismatch' });
    expect((await admin.order.findUniqueOrThrow({ where: { id: o.id } })).paymentProvider).toBe('iyzico');
    expect((await admin.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).sold).toBe(0);
  }, 30_000);

  it('bağ: başka ödeme oturumunun callback’i → manual_review, bilet yok', async () => {
    const tt = await ticketType(5);
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const r = await payWith(o.id, `${tag}-sess-x`, { sessionId: 'tok-baska-oturum' });
    expect(r).toMatchObject({ outcome: 'manual_review', reason: 'binding:session_mismatch' });
    expect(await admin.purchasedTicket.count({ where: { orderId: o.id } })).toBe(0);
    expect((await admin.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('pending');
    // Doğru oturum → normal biletlenir
    const ok = await payWith(o.id, `${tag}-sess-ok`, { sessionId: o.paymentSessionId! });
    expect(ok.outcome).toBe('fulfilled');
  }, 30_000);

  it('bağ: yanlış para birimi (tutar olmasa bile) → manual_review, bilet yok', async () => {
    const tt = await ticketType(5);
    const a = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const b = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const ra = await payWith(a.id, `${tag}-usd-a`, { currency: 'USD' });
    const rb = await payWith(b.id, `${tag}-usd-b`, { currency: 'USD', amount: null });
    for (const [r, o] of [[ra, a], [rb, b]] as const) {
      expect(r).toMatchObject({ outcome: 'manual_review', reason: 'binding:currency_mismatch' });
      expect(await admin.purchasedTicket.count({ where: { orderId: o.id } })).toBe(0);
      expect((await admin.paymentCapture.findFirstOrThrow({ where: { orderId: o.id } })).status).toBe('manual_review');
    }
    const { verifyOrderPaymentAmount } = await import('./verify-order-payment');
    expect(await verifyOrderPaymentAmount({ orderId: b.id, currency: 'USD', provider: 'iyzico' })).toMatchObject({ ok: false });
  }, 30_000);

  it('bağ: sepet grubunda farklı oturuma ait kardeş → manual_review, hiçbir kardeş biletlenmez', async () => {
    const tt = await ticketType(5);
    const a = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const b = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const group = crypto.randomUUID();
    await admin.order.update({ where: { id: a.id }, data: { cartGroupId: group } });
    await admin.order.update({ where: { id: b.id }, data: { cartGroupId: group } });
    const r = await payWith(a.id, `${tag}-cart-x`, { amount: 200 });
    expect(r).toMatchObject({ outcome: 'manual_review', reason: 'binding:cart_group_mismatch' });
    expect(await admin.purchasedTicket.count({ where: { orderId: { in: [a.id, b.id] } } })).toBe(0);
  }, 30_000);

  // ── Ödeme anında iptal edilmiş etkinlik ──────────────────────────

  async function separateEvent(label: string) {
    const ev = await admin.event.findUniqueOrThrow({ where: { id: base.event } });
    const start = new Date(Date.now() + 9 * 864e5);
    const event = await admin.event.create({
      data: {
        slug: `${tag}-${label}-${++seq}`, title: `FIN ${label}`, description: 'x',
        organizerId: base.organizer, cityId: ev.cityId, categoryId: ev.categoryId,
        coverImage: 'https://example.test/c.jpg', startDate: start,
        endDate: new Date(start.getTime() + 3 * 36e5), status: 'published'
      }
    });
    const tt = await admin.ticketType.create({
      data: {
        eventId: event.id, name: `Genel ${++seq}`, price: 100, quantity: 10, capacity: 10,
        saleStartDate: new Date(Date.now() - 864e5), saleEndDate: new Date(Date.now() + 6 * 864e5)
      }
    });
    const order = await admin.order.create({
      data: {
        userId: base.user, eventId: event.id, organizerId: base.organizer, subtotal: 100, total: 100,
        paymentProvider: 'iyzico', status: 'pending', paymentSessionId: `tok-${++seq}`,
        expiresAt: new Date(Date.now() + 15 * 60e3),
        items: { create: { ticketTypeId: tt.id, quantity: 1, unitPrice: 100 } }
      }
    });
    await admin.transaction.create({
      data: { orderId: order.id, organizerId: base.organizer, amount: 100, status: 'pending', provider: 'iyzico' }
    });
    return { event, tt, order };
  }

  it('iptal edilmiş etkinliğe başarılı ödeme: tahsilat refund_required, GEÇERLİ bilet yok, başka siparişe bağlanmaz', async () => {
    const { event, tt, order } = await separateEvent('cancelled');
    // Aynı kullanıcının aynı etkinlikte ödenmiş başka siparişi olsa bile ona iliştirilmez
    await admin.event.update({ where: { id: event.id }, data: { status: 'cancelled' } });
    const r = await pay(order.id, `${tag}-evcancel`);
    expect(r).toMatchObject({ outcome: 'refund_required', reason: 'event_cancelled' });
    const cap = await admin.paymentCapture.findFirstOrThrow({ where: { providerPaymentId: `${tag}-evcancel` } });
    expect(cap).toMatchObject({ orderId: order.id, status: 'refund_required', reason: 'event_cancelled' });
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(0);
    expect(await admin.purchasedTicket.count({ where: { eventId: event.id, status: 'VALID' } })).toBe(0);
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).not.toBe('paid');
    expect((await admin.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).sold).toBe(0);
    // Tekrar gelen callback de bilet üretmez
    expect((await pay(order.id, `${tag}-evcancel`)).outcome).toBe('refund_required');
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(0);
  }, 30_000);

  it('ertelenen etkinlik (tarih değişti) normal biletlenir', async () => {
    const { event, order } = await separateEvent('postponed');
    const later = new Date(event.startDate.getTime() + 30 * 864e5);
    await admin.event.update({ where: { id: event.id }, data: { startDate: later, endDate: new Date(later.getTime() + 36e5) } });
    const r = await pay(order.id, `${tag}-postponed`);
    expect(r.outcome).toBe('fulfilled');
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'VALID' } })).toBe(1);
  }, 30_000);

  it('eşzamanlı iptal + callback: iptal kilidi tutarken gelen ödeme iptali bekler ve bilet üretmez', async () => {
    const { event, order } = await separateEvent('race-lock');
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    // İptal işlemi: etkinlik satırını güncelledi ama henüz commit etmedi
    const cancelTx = admin.$transaction(async (tx) => {
      await tx.event.update({ where: { id: event.id }, data: { status: 'cancelled' } });
      locked();
      await held;
    }, { timeout: 20_000 });
    await isLocked;
    const pending = pay(order.id, `${tag}-race-lock`);
    await new Promise((r) => setTimeout(r, 400));
    release();
    await cancelTx;
    const r = await pending;
    expect(r).toMatchObject({ outcome: 'refund_required', reason: 'event_cancelled' });
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(0);
  }, 30_000);

  it('eşzamanlı iptal + callback (yarış): sonuç her zaman tutarlı', async () => {
    for (let i = 0; i < 6; i++) {
      const { event, order } = await separateEvent(`race-${i}`);
      const pid = `${tag}-race-${i}`;
      const [r] = await Promise.all([
        pay(order.id, pid),
        admin.event.update({ where: { id: event.id }, data: { status: 'cancelled' } })
      ]);
      const cap = await admin.paymentCapture.findFirstOrThrow({ where: { providerPaymentId: pid } });
      const valid = await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'VALID' } });
      const o = await admin.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(cap.orderId).toBe(order.id);
      if (r.outcome === 'fulfilled') {
        // Ödeme iptalden önce işlendi: bilet var, sipariş paid (iptal akışı kapsar)
        expect(cap.status).toBe('fulfilled');
        expect(valid).toBe(1);
        expect(o.status).toBe('paid');
      } else {
        expect(r).toMatchObject({ outcome: 'refund_required', reason: 'event_cancelled' });
        expect(cap.status).toBe('refund_required');
        expect(valid).toBe(0);
        expect(o.status).not.toBe('paid');
      }
      expect((await admin.event.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('cancelled');
    }
  }, 60_000);

  // ── İade ─────────────────────────────────────────────────────────

  it('başarılı iade: sipariş refunded, biletler REFUNDED, stok geri, denetim logu', async () => {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({});
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order, tt } = await paidOrder(2);
    const r = await processOrderRefund({ orderId: order.id, reason: 'test' });
    expect(r).toMatchObject({ ok: true, outcome: 'succeeded' });
    expect(fake.refundCalls).toHaveLength(1);
    expect(fake.refundCalls[0]).toMatchObject({ amount: 200, refundId: r.refundId });
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('refunded');
    expect((await admin.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).sold).toBe(0);
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'REFUNDED' } })).toBe(2);
    expect(await admin.accountingAuditLog.count({ where: { entityId: r.refundId!, action: 'refund.succeeded' } })).toBe(1);
  }, 30_000);

  it('başarısız iade: biletler VALID’e döner, sipariş paid kalır, stok değişmez', async () => {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({ refund: async () => ({ ok: false, outcome: 'failed', errorCode: '5001', error: 'red' }) });
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order, tt } = await paidOrder(1);
    const r = await processOrderRefund({ orderId: order.id });
    expect(r).toMatchObject({ ok: false, outcome: 'failed' });
    expect((await admin.paymentRefund.findUniqueOrThrow({ where: { id: r.refundId! } })).status).toBe('failed');
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'VALID' } })).toBe(1);
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('paid');
    expect((await admin.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).sold).toBe(1);
  }, 30_000);

  it('sağlayıcı iade geçmişi doğrulanamadı: IBAN verilse bile banka iadesine düşülmez (çift ödeme yok)', async () => {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({
      refund: async () => ({ ok: false, outcome: 'failed', errorCode: 'PROVIDER_HISTORY_UNVERIFIED', error: 'panelde iade var' })
    });
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order } = await paidOrder(1);
    const r = await processOrderRefund({
      orderId: order.id,
      fallbackBankRefund: true,
      bankDetails: { accountHolder: 'Test Kişi', iban: 'TR330006100519786457841326' }
    });
    expect(r).toMatchObject({ ok: false, outcome: 'failed' });
    expect(r.bankRefundRequestId).toBeUndefined();
    expect(await admin.bankRefundRequest.count({ where: { orderId: order.id } })).toBe(0);
    expect((await admin.paymentRefund.findUniqueOrThrow({ where: { id: r.refundId! } })).status).toBe('failed');
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'VALID' } })).toBe(1);
  }, 30_000);

  it('kısmi iade: 4 biletlik 400 TL siparişte 2+2 iade toplam 400 TL (eski hesap 600 TL üretirdi)', async () => {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({});
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order } = await paidOrder(4);
    const tickets = await admin.purchasedTicket.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'asc' } });
    const r1 = await processOrderRefund({ orderId: order.id, ticketIds: tickets.slice(0, 2).map((t) => t.id) });
    const r2 = await processOrderRefund({ orderId: order.id, ticketIds: tickets.slice(2).map((t) => t.id) });
    expect(r1.ok && r2.ok).toBe(true);
    expect(fake.refundCalls.map((c) => c.amount)).toEqual([200, 200]);
    const sum = await admin.paymentRefund.aggregate({ where: { orderId: order.id, status: 'succeeded' }, _sum: { amountMinor: true } });
    expect(sum._sum?.amountMinor).toBe(40000);
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('refunded');
  }, 30_000);

  it('iade tutarı sınırı: eski sistemde iade edilmiş biletler düşülür, toplam tahsilatı aşamaz', async () => {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({});
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order } = await paidOrder(3, 50); // 150 TL
    const tickets = await admin.purchasedTicket.findMany({ where: { orderId: order.id } });
    // Defter öncesi (eski sistem) 1 bilet iade edilmiş
    await admin.purchasedTicket.update({ where: { id: tickets[0].id }, data: { status: 'REFUNDED' } });
    const r = await processOrderRefund({ orderId: order.id });
    expect(r.ok).toBe(true);
    expect(fake.refundCalls[0].amount).toBe(100); // 150 − 50
  }, 30_000);

  // main'deki order-refund.test.ts senaryolarının defter tabanlı karşılıkları
  it('parasız iptal edilmiş bilet varsa para iadesi yapılmaz: PSP çağrılmaz, banka iadesi açılmaz, biletler değişmez', async () => {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({});
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order } = await paidOrder(4); // 400 TL
    const tickets = await admin.purchasedTicket.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'asc' } });
    await admin.purchasedTicket.update({ where: { id: tickets[0].id }, data: { status: 'CANCELLED', deletedAt: new Date() } });
    const r = await processOrderRefund({
      orderId: order.id,
      bankDetails: { accountHolder: 'Test Kişi', iban: 'TR000000000000000000000000' }
    });
    expect(r.ok).toBe(false);
    expect(fake.refundCalls).toHaveLength(0);
    expect(await admin.paymentRefund.count({ where: { orderId: order.id } })).toBe(0);
    expect(await admin.bankRefundRequest.count({ where: { orderId: order.id } })).toBe(0);
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'VALID' } })).toBe(3);
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('paid');
  }, 30_000);

  it('önceki banka iade talebi (defter öncesi): o bilet düşülür, PSP iadesi toplamı aşmaz', async () => {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({});
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order } = await paidOrder(2); // 200 TL
    const tickets = await admin.purchasedTicket.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'asc' } });
    await admin.purchasedTicket.update({ where: { id: tickets[0].id }, data: { status: 'REFUNDED' } });
    await admin.bankRefundRequest.create({
      data: { orderId: order.id, amount: 100, accountHolder: 'Test Kişi', iban: 'TR000000000000000000000000' }
    });
    const r = await processOrderRefund({ orderId: order.id });
    expect(r.ok).toBe(true);
    expect(fake.refundCalls).toHaveLength(1);
    expect(fake.refundCalls[0].amount).toBe(100); // 200 − banka ile iade edilen 100
  }, 30_000);

  it('duplicate refund: ikinci istek PSP çağırmaz', async () => {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({});
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order } = await paidOrder(1);
    const first = await processOrderRefund({ orderId: order.id });
    expect(first.ok).toBe(true);
    await expect(processOrderRefund({ orderId: order.id })).rejects.toThrow();
    expect(fake.refundCalls).toHaveLength(1);
  }, 30_000);

  it('eşzamanlı 5 iade isteği: tek PSP çağrısı, tek başarılı satır', async () => {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({
      refund: async () => {
        await new Promise((r) => setTimeout(r, 200));
        return { ok: true, outcome: 'succeeded', providerRefundId: 'x' };
      }
    });
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order } = await paidOrder(2);
    const res = await Promise.allSettled(Array.from({ length: 5 }, () => processOrderRefund({ orderId: order.id })));
    const ok = res.filter((r) => r.status === 'fulfilled' && r.value.ok);
    expect(ok).toHaveLength(1);
    expect(fake.refundCalls).toHaveLength(1);
    expect(await admin.paymentRefund.count({ where: { orderId: order.id } })).toBe(1);
  }, 30_000);

  it('iade API timeout: sonuç unknown, biletler sahiplenilmiş kalır, yeniden gönderilmez', async () => {
    const { __setRefundProviderResolverForTests, __setRefundTimeoutForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({ refund: () => new Promise(() => {}) });
    __setRefundProviderResolverForTests(() => fake.provider);
    __setRefundTimeoutForTests(150);
    const { order } = await paidOrder(1);
    const r = await processOrderRefund({ orderId: order.id });
    expect(r).toMatchObject({ ok: false, outcome: 'unknown' });
    const row = await admin.paymentRefund.findUniqueOrThrow({ where: { id: r.refundId! } });
    expect(row).toMatchObject({ status: 'unknown', errorCode: 'TIMEOUT' });
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'REFUNDED' } })).toBe(1);
    await expect(processOrderRefund({ orderId: order.id })).rejects.toThrow();
    expect(fake.refundCalls).toHaveLength(1);
  }, 30_000);

  it('sağlayıcı iadeyi yaptı ama yanıt kayboldu: unknown → admin doğrulayıp succeeded işaretler', async () => {
    const { __setRefundProviderResolverForTests, resolveRefundManually } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    let moneyMoved = 0;
    const fake = fakeProvider({
      refund: async (input) => {
        moneyMoved += input.amount; // PSP tarafında iade gerçekleşti
        throw new Error('socket hang up');
      }
    });
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order, tt } = await paidOrder(1);
    const r = await processOrderRefund({ orderId: order.id });
    expect(r.outcome).toBe('unknown');
    expect(moneyMoved).toBe(100);
    await expect(
      resolveRefundManually({ refundId: r.refundId!, outcome: 'succeeded', note: 'kısa', actorId: base.user })
    ).rejects.toThrow();
    // Yalnızca admin notu yeterli değil: sağlayıcı kanıtı zorunlu
    await expect(
      resolveRefundManually({ refundId: r.refundId!, outcome: 'succeeded', note: 'iyzico panelinde iade görüldü', actorId: base.user })
    ).rejects.toThrow(/referans/);
    await resolveRefundManually({
      refundId: r.refundId!, outcome: 'succeeded', note: 'iyzico panelinde iade görüldü', actorId: base.user,
      evidence: { providerReference: 'TEST-REF-0001', method: 'provider_panel' }
    });
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('refunded');
    expect((await admin.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).sold).toBe(0);
    expect(fake.refundCalls).toHaveLength(1);
    expect(await admin.accountingAuditLog.count({ where: { entityId: r.refundId!, action: 'refund.manual_succeeded' } })).toBe(1);
  }, 30_000);

  it('worker yarıda kesildi: eski processing → unknown, eski pending → failed + biletler serbest', async () => {
    const { markStaleRefunds, openTicketRefund } = await import('./refunds');
    const a = await paidOrder(1);
    const b = await paidOrder(1);
    const ta = await admin.purchasedTicket.findFirstOrThrow({ where: { orderId: a.order.id } });
    const tb = await admin.purchasedTicket.findFirstOrThrow({ where: { orderId: b.order.id } });
    const ra = await openTicketRefund({ orderId: a.order.id, ticketIds: [ta.id] });
    const rb = await openTicketRefund({ orderId: b.order.id, ticketIds: [tb.id] });
    await admin.paymentRefund.update({ where: { id: ra.id }, data: { status: 'processing' } });
    const old = new Date(Date.now() - 60 * 60e3);
    // updated_at saat dilimsiz `timestamp`; Prisma UTC yazar. JS Date parametresi
    // timestamptz gider ve oturum saat dilimine çevrilirdi → açıkça UTC'ye çevir.
    await admin.$executeRaw`UPDATE payment_refunds SET updated_at = (${old}::timestamptz AT TIME ZONE 'UTC') WHERE id IN (${ra.id}::uuid, ${rb.id}::uuid)`;
    const res = await markStaleRefunds();
    expect(res.unknown).toBeGreaterThanOrEqual(1);
    expect((await admin.paymentRefund.findUniqueOrThrow({ where: { id: ra.id } })).status).toBe('unknown');
    expect((await admin.paymentRefund.findUniqueOrThrow({ where: { id: rb.id } })).status).toBe('failed');
    expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: tb.id } })).status).toBe('VALID');
    expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: ta.id } })).status).toBe('REFUNDED');
  }, 30_000);

  it('işlem yeniden başlatıldı: pending olmayan iade satırı için PSP tekrar çağrılmaz', async () => {
    const { __setRefundProviderResolverForTests, executeRefund } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({});
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order } = await paidOrder(1);
    const r = await processOrderRefund({ orderId: order.id });
    const again = await executeRefund(r.refundId!);
    expect(again.errorCode).toBe('NOT_PENDING');
    expect(fake.refundCalls).toHaveLength(1);
  }, 30_000);

  it('Preview’dan gerçek iade girişimi: canlı iyzico reddedilir, istek gönderilmez, biletler serbest', async () => {
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const saved = { ...process.env };
    process.env.VERCEL_ENV = 'preview';
    process.env.IYZICO_API_KEY = 'dummy';
    process.env.IYZICO_SECRET_KEY = 'dummy';
    process.env.IYZICO_BASE_URL = 'https://api.iyzipay.com';
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const { order } = await paidOrder(1);
      const r = await processOrderRefund({ orderId: order.id });
      expect(r).toMatchObject({ ok: false, outcome: 'failed' });
      const row = await admin.paymentRefund.findUniqueOrThrow({ where: { id: r.refundId! } });
      expect(row.errorCode).toBe('BF_LIVE_OPERATION_BLOCKED');
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(await admin.purchasedTicket.count({ where: { orderId: order.id, status: 'VALID' } })).toBe(1);
    } finally {
      fetchSpy.mockRestore();
      process.env = saved;
    }
  }, 30_000);

  it('yetkisiz iade isteği: admin iade ucu oturumsuz istekte 401/403, PSP çağrılmaz', async () => {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const fake = fakeProvider({});
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order } = await paidOrder(1);
    const { POST } = await import('@/app/api/admin/orders/[orderId]/refund/route');
    const { NextRequest } = await import('next/server');
    const req = new NextRequest(`https://admin.biletfeed.com/api/admin/orders/${order.id}/refund`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://admin.biletfeed.com' },
      body: '{}'
    });
    const res = await POST(req, { params: Promise.resolve({ orderId: order.id }) });
    expect([401, 403]).toContain(res!.status);
    expect(fake.refundCalls).toHaveLength(0);
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('paid');
  }, 30_000);

  // ── 02.1: kırılım bazlı iade, ödeme kimliği çakışması ────────────

  /** Her bilet ayrı iyzico kırılımı (itemTransactions) olarak ödenir */
  async function paidMultiItemOrder(quantity: number, price = 100) {
    const { handleVerifiedPayment } = await import('./captures');
    const tt = await ticketType(100, price);
    const order = await pendingOrder({ ticketTypeId: tt.id, quantity, price });
    const pid = `${tag}-mi${++seq}`;
    const items = Array.from({ length: quantity }, (_, i) => ({
      paymentTransactionId: `${pid}-tx${i + 1}`, itemId: tt.id, paidPriceMinor: price * 100
    }));
    const res = await handleVerifiedPayment({
      provider: 'iyzico',
      verified: { orderId: order.id, providerPaymentId: pid, amount: order.total, currency: 'TRY', items }
    });
    expect(res.outcome).toBe('fulfilled');
    return { order, tt, pid, items };
  }

  it('çok kırılımlı ödeme, kırılım iadesi kapalı: istek gönderilmez, iade failed (MULTI_ITEM_V1_UNSUPPORTED)', async () => {
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({});
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order } = await paidMultiItemOrder(2);
    const r = await processOrderRefund({ orderId: order.id });
    expect(r.ok).toBe(false);
    expect(fake.refundCalls).toHaveLength(0);
    const row = await admin.paymentRefund.findFirstOrThrow({ where: { orderId: order.id } });
    expect(row.status).toBe('failed');
    expect(row.errorCode).toBe('MULTI_ITEM_V1_UNSUPPORTED');
    // Biletler serbest kalır, sipariş ödenmiş kalır
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('paid');
  }, 30_000);

  it('çok kırılım (bayrak açık): 1. kırılım başarılı, 2. başarısız → manual_review; failed olarak kapatılamaz', async () => {
    vi.stubEnv('IYZICO_MULTI_ITEM_REFUND_ENABLED', 'true');
    const { __setRefundProviderResolverForTests, resolveRefundManually } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({
      refund: async (input) =>
        input.paymentTransactionId?.endsWith('-tx1')
          ? { ok: true, outcome: 'succeeded', providerRefundId: 'rf-1' }
          : { ok: false, outcome: 'failed', errorCode: '10000', error: 'reddedildi' }
    });
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order, pid } = await paidMultiItemOrder(2);
    const r = await processOrderRefund({ orderId: order.id });
    expect(r.outcome).toBe('manual_review');
    expect(fake.refundCalls.map((c) => [c.paymentTransactionId, c.amount])).toEqual([
      [`${pid}-tx1`, 100], [`${pid}-tx2`, 100]
    ]);
    const row = await admin.paymentRefund.findFirstOrThrow({ where: { orderId: order.id }, include: { items: true } });
    expect(row.status).toBe('manual_review');
    expect(row.errorCode).toBe('PARTIAL_ITEM_FAILURE');
    const byTx = Object.fromEntries(row.items.map((i) => [i.paymentTransactionId, i.status]));
    expect(byTx).toEqual({ [`${pid}-tx1`]: 'succeeded', [`${pid}-tx2`]: 'failed' });
    // Para kısmen döndü: "başarısız" kapatma reddedilir (biletler yeniden satılmaz)
    await expect(
      resolveRefundManually({ refundId: row.id, outcome: 'failed', note: 'iade başarısız sayılsın', actorId: base.user })
    ).rejects.toThrow();
    expect((await admin.paymentRefund.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('manual_review');
  }, 30_000);

  it('çok kırılım (bayrak açık): 1. kırılım belirsiz → sonraki kırılım GÖNDERİLMEZ', async () => {
    vi.stubEnv('IYZICO_MULTI_ITEM_REFUND_ENABLED', 'true');
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({
      refund: async () => ({ ok: false, outcome: 'unknown', errorCode: 'NETWORK_OR_TIMEOUT', error: 'zaman aşımı' })
    });
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order, pid } = await paidMultiItemOrder(2);
    const r = await processOrderRefund({ orderId: order.id });
    expect(r.outcome).toBe('unknown');
    expect(fake.refundCalls).toHaveLength(1);
    const row = await admin.paymentRefund.findFirstOrThrow({ where: { orderId: order.id }, include: { items: true } });
    expect(row.status).toBe('unknown');
    const byTx = Object.fromEntries(row.items.map((i) => [i.paymentTransactionId, [i.status, i.errorCode]]));
    expect(byTx[`${pid}-tx1`]).toEqual(['unknown', 'NETWORK_OR_TIMEOUT']);
    expect(byTx[`${pid}-tx2`]).toEqual(['failed', 'NOT_SENT_AFTER_PREVIOUS_ITEM']);
    // Belirsiz iade açıkken ikinci iade açılamaz (çift iade yok)
    const again = await processOrderRefund({ orderId: order.id }).catch((e: Error) => ({ ok: false, message: e.message }));
    expect(again.ok).toBe(false);
    expect(fake.refundCalls).toHaveLength(1);
  }, 30_000);

  it('kısmi iadeler kırılım kapasitesini aşamaz: önceki kısmi iade sonrası kalan kırılımdan düşülür', async () => {
    vi.stubEnv('IYZICO_MULTI_ITEM_REFUND_ENABLED', 'true');
    const { __setRefundProviderResolverForTests } = await import('./refunds');
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const fake = fakeProvider({});
    __setRefundProviderResolverForTests(() => fake.provider);
    const { order, pid } = await paidMultiItemOrder(3);
    const tickets = await admin.purchasedTicket.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'asc' } });
    expect((await processOrderRefund({ orderId: order.id, ticketIds: [tickets[0].id] })).ok).toBe(true);
    expect((await processOrderRefund({ orderId: order.id, ticketIds: tickets.slice(1).map((t) => t.id) })).ok).toBe(true);
    // Her kırılım bir kez ve tam tutarıyla iade edildi
    expect(fake.refundCalls.map((c) => c.paymentTransactionId)).toEqual([`${pid}-tx1`, `${pid}-tx2`, `${pid}-tx3`]);
    const items = await admin.paymentRefundItem.findMany({ where: { refund: { orderId: order.id } } });
    const perTx = new Map<string, number>();
    for (const i of items) perTx.set(i.paymentTransactionId, (perTx.get(i.paymentTransactionId) ?? 0) + i.amountMinor);
    expect([...perTx.values()].every((v) => v === 10000)).toBe(true);
    expect((await admin.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('refunded');
  }, 30_000);

  it('aynı ödeme kimliği ikinci siparişe bağlanamaz: manual_review, bilet üretilmez', async () => {
    const { handleVerifiedPayment } = await import('./captures');
    const tt = await ticketType(10);
    const a = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const b = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const pid = `${tag}-dup`;
    expect((await pay(a.id, pid)).outcome).toBe('fulfilled');
    const res = await handleVerifiedPayment({
      provider: 'iyzico',
      verified: { orderId: b.id, providerPaymentId: pid, amount: b.total, currency: 'TRY' }
    });
    expect(res.outcome).toBe('manual_review');
    expect(await admin.purchasedTicket.count({ where: { orderId: b.id } })).toBe(0);
    expect((await admin.order.findUniqueOrThrow({ where: { id: b.id } })).status).not.toBe('paid');
    const caps = await admin.paymentCapture.findMany({ where: { providerPaymentId: pid } });
    expect(caps).toHaveLength(1);
    expect(caps[0].orderId).toBe(a.id);
    expect((caps[0].metadata as Record<string, unknown>).paymentIdConflict).toBe(true);
    const ev = await admin.accountingAuditLog.count({ where: { action: 'capture.payment_id_conflict', entityId: caps[0].id } });
    expect(ev).toBeGreaterThanOrEqual(1);
  }, 30_000);

  it('tahsilat tutarı kuruş olarak saklanır; kırılımlar kalıcı', async () => {
    const { order, pid, items } = await paidMultiItemOrder(2, 49.99);
    const cap = await admin.paymentCapture.findFirstOrThrow({ where: { providerPaymentId: pid } });
    expect(cap.orderId).toBe(order.id);
    expect(cap.amountMinor).toBe(9998);
    expect(cap.items).toEqual(items);
  }, 30_000);

  // ── Biletsiz tahsilat iadesi ve mutabakat ────────────────────────

  it('refund_required tahsilat: admin iadesi başarılı → tahsilat refunded, sipariş refunded', async () => {
    const { __setRefundProviderResolverForTests, refundCapture } = await import('./refunds');
    const fake = fakeProvider({});
    __setRefundProviderResolverForTests(() => fake.provider);
    const tt = await ticketType(1);
    await admin.ticketType.update({ where: { id: tt.id }, data: { sold: 1 } });
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    const r = await pay(o.id, `${tag}-capref`);
    expect(r.outcome).toBe('refund_required');
    // Bayrak kapalıyken tahsilat iadesi sağlayıcıya hiç gitmez
    vi.stubEnv('CAPTURE_REFUND_ENABLED', '');
    await expect(refundCapture({ captureId: r.captureId!, actorId: base.user, actorRole: 'admin' })).rejects.toThrow(/etkin/);
    expect(fake.refundCalls).toHaveLength(0);
    vi.stubEnv('CAPTURE_REFUND_ENABLED', 'true');
    const res = await refundCapture({ captureId: r.captureId!, actorId: base.user, actorRole: "admin" });
    expect(res.outcome).toBe('succeeded');
    expect(fake.refundCalls[0]).toMatchObject({ amount: 100, paymentId: `${tag}-capref` });
    expect((await admin.paymentCapture.findUniqueOrThrow({ where: { id: r.captureId! } })).status).toBe('refunded');
    expect((await admin.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('refunded');
    // İkinci iade denemesi reddedilir
    await expect(refundCapture({ captureId: r.captureId! })).rejects.toThrow();
    expect(fake.refundCalls).toHaveLength(1);
  }, 30_000);

  it('mutabakat: callback’i kaybolmuş ödenmiş sipariş iptal edilmez, biletlenir', async () => {
    const { __setReconciliationProviderResolverForTests, runPaymentReconciliation } = await import('./reconciliation');
    const tt = await ticketType(5);
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    await admin.order.update({ where: { id: o.id }, data: { expiresAt: new Date(Date.now() - 60e3) } });
    const fake = fakeProvider({
      retrieve: async (order) =>
        order.id === o.id
          ? { valid: true, orderId: o.id, providerPaymentId: `${tag}-lost-cb`, status: 'paid', amount: 100, currency: 'TRY' }
          : { valid: false, orderId: order.id, providerPaymentId: '', status: 'failed' }
    });
    __setReconciliationProviderResolverForTests(() => fake.provider);
    const report = await runPaymentReconciliation();
    expect(report.paidFoundAtProvider).toBeGreaterThanOrEqual(1);
    expect((await admin.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('paid');
    expect(await admin.purchasedTicket.count({ where: { orderId: o.id } })).toBe(1);
    expect(fake.refundCalls).toHaveLength(0);
  }, 30_000);

  it('mutabakat: PSP sorgulanamazsa sipariş iptal edilmez; otomatik iade varsayılan kapalı', async () => {
    const { __setReconciliationProviderResolverForTests, runPaymentReconciliation } = await import('./reconciliation');
    const tt = await ticketType(5);
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    await admin.order.update({ where: { id: o.id }, data: { expiresAt: new Date(Date.now() - 60e3) } });
    const fake = fakeProvider({ retrieve: async () => { throw new Error('ETIMEDOUT'); } });
    __setReconciliationProviderResolverForTests(() => fake.provider);
    const report = await runPaymentReconciliation();
    expect(report.lookupFailures).toBeGreaterThanOrEqual(1);
    expect(report.autoRefunds).toBe(0);
    expect((await admin.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('pending');
    expect(fake.refundCalls).toHaveLength(0);
  }, 30_000);

  // ── Belirsiz PSP durumu ──────────────────────────────────────────

  /** Test dışı bekleyen siparişler için açık "başarısız" (önceki çalıştırmalardan kalanları temizler) */
  function retrieveFor(
    target: string,
    impl: () => Promise<PaymentVerifyResult | null>,
    calls: string[] = []
  ) {
    return async (order: { id: string; paymentSessionId: string | null }) => {
      calls.push(order.id);
      if (order.id === target) return impl();
      return { valid: true, orderId: order.id, providerPaymentId: '', status: 'failed' as const };
    };
  }

  it('belirsiz PSP durumu (null / sonuçlanmamış / farklı sipariş) başarısız sayılmaz: sipariş iptal edilmez', async () => {
    const { __setReconciliationProviderResolverForTests, runPaymentReconciliation } = await import('./reconciliation');
    const tt = await ticketType(5);
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    await admin.order.update({ where: { id: o.id }, data: { expiresAt: new Date(Date.now() - 60e3) } });
    const answers: Array<() => Promise<PaymentVerifyResult | null>> = [
      async () => null,
      async () => ({ valid: false, orderId: o.id, providerPaymentId: '', status: 'failed' }),
      async () => ({ valid: true, orderId: crypto.randomUUID(), providerPaymentId: `${tag}-other`, status: 'paid', amount: 100, currency: 'TRY' })
    ];
    for (const answer of answers) {
      const fake = fakeProvider({ retrieve: retrieveFor(o.id, answer) });
      __setReconciliationProviderResolverForTests(() => fake.provider);
      const report = await runPaymentReconciliation();
      expect(report.unknownStatus).toBeGreaterThanOrEqual(1);
      expect(report.unknownEscalated).toBe(0);
      expect((await admin.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('pending');
      expect(await admin.paymentCapture.count({ where: { orderId: o.id } })).toBe(0);
    }
    // Sorgulama yeteneği olmayan / çözümlenemeyen sağlayıcı da belirsizdir
    __setReconciliationProviderResolverForTests(() => fakeProvider({}).provider);
    await runPaymentReconciliation();
    __setReconciliationProviderResolverForTests(() => { throw new Error('not configured'); });
    await runPaymentReconciliation();
    expect((await admin.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('pending');
    // PSP'nin AÇIK başarısız sonucu → iptal
    const fake = fakeProvider({
      retrieve: retrieveFor(o.id, async () => ({ valid: true, orderId: o.id, providerPaymentId: '', status: 'failed' }))
    });
    __setReconciliationProviderResolverForTests(() => fake.provider);
    await runPaymentReconciliation();
    expect((await admin.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('cancelled');
  }, 30_000);

  it('48 saat sonra hâlâ belirsiz: manual_review işareti, sipariş iptal edilmez, görünür kalır; geç ödeme işareti kapatır', async () => {
    const { __setReconciliationProviderResolverForTests, runPaymentReconciliation } = await import('./reconciliation');
    const tt = await ticketType(5);
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    await admin.order.update({ where: { id: o.id }, data: { expiresAt: new Date(Date.now() - 49 * 3600e3) } });
    const calls: string[] = [];
    const fake = fakeProvider({ retrieve: retrieveFor(o.id, async () => { throw new Error('ETIMEDOUT'); }, calls) });
    __setReconciliationProviderResolverForTests(() => fake.provider);

    const r1 = await runPaymentReconciliation();
    expect(r1.unknownEscalated).toBeGreaterThanOrEqual(1);
    const order1 = await admin.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(order1.status).toBe('pending');
    const marker = await admin.paymentCapture.findFirstOrThrow({ where: { orderId: o.id } });
    expect(marker).toMatchObject({
      providerPaymentId: `unverified:${o.id}`,
      status: 'manual_review',
      reason: 'psp_status_unknown',
      source: 'reconciliation',
      amountMinor: null
    });
    expect((marker.metadata as Record<string, unknown>).unverifiedPayment).toBe(true);
    // Admin kuyruğunda görünür (manual_review)
    expect(await admin.paymentCapture.count({ where: { status: 'manual_review', orderId: o.id } })).toBe(1);

    // Sonraki tur: tekrar sorgulanmaz, ikinci işaret yazılmaz, sipariş hâlâ bekler
    const before = calls.filter((id) => id === o.id).length;
    await runPaymentReconciliation();
    expect(calls.filter((id) => id === o.id).length).toBe(before);
    expect(await admin.paymentCapture.count({ where: { orderId: o.id } })).toBe(1);
    expect((await admin.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('pending');
    expect(fake.refundCalls).toHaveLength(0);

    // Geç gelen gerçek ödeme normal işlenir, işaret kendiliğinden kapanır
    const r = await pay(o.id, `${tag}-late-real`);
    expect(r.outcome).toBe('fulfilled');
    expect((await admin.paymentCapture.findUniqueOrThrow({ where: { id: marker.id } })).status).toBe('resolved');
  }, 30_000);

  it('belirsiz durum işareti iade edilemez (PSP çağrılmaz); admin kapatınca sipariş iptal edilir', async () => {
    const { __setReconciliationProviderResolverForTests, runPaymentReconciliation } = await import('./reconciliation');
    const { __setRefundProviderResolverForTests, refundCapture } = await import('./refunds');
    const { resolveCaptureManually } = await import('@/lib/services/admin-finance');
    const tt = await ticketType(5);
    const o = await pendingOrder({ ticketTypeId: tt.id, quantity: 1 });
    await admin.order.update({ where: { id: o.id }, data: { expiresAt: new Date(Date.now() - 49 * 3600e3) } });
    const fake = fakeProvider({ retrieve: retrieveFor(o.id, async () => null) });
    __setReconciliationProviderResolverForTests(() => fake.provider);
    __setRefundProviderResolverForTests(() => fake.provider);
    await runPaymentReconciliation();
    const marker = await admin.paymentCapture.findFirstOrThrow({ where: { orderId: o.id } });
    vi.stubEnv('CAPTURE_REFUND_ENABLED', 'true');
    await expect(
      refundCapture({ captureId: marker.id, actorId: base.user, actorRole: 'admin', allowManualReview: true })
    ).rejects.toMatchObject({ code: 'capture_unverified' });
    expect(fake.refundCalls).toHaveLength(0);
    await resolveCaptureManually({ captureId: marker.id, note: 'PSP panelinde ödeme yok', actorId: base.user });
    expect((await admin.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('cancelled');
    expect((await admin.paymentCapture.findUniqueOrThrow({ where: { id: marker.id } })).status).toBe('resolved');
  }, 30_000);
});
